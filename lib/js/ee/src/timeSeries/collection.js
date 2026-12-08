import {defer, map, of, switchMap} from 'rxjs'

import {toGeometry$} from '#sepal/ee/aoi'
import ee from '#sepal/ee/ee'
import addTasseledCap from '#sepal/ee/optical/addTasseledCap'
import {allScenes as createOpticalCollection} from '#sepal/ee/optical/collection'
import {calculateIndex, supportedIndexes} from '#sepal/ee/optical/indexes'
import {createCollection as createPlanetCollection} from '#sepal/ee/planet/collection'
import {createCollection as createRadarCollection} from '#sepal/ee/radar/collection'
import recipeRef from '#sepal/ee/recipeRef'
import {validateEEImageCollection} from '#sepal/ee/validate'
import {ClientException} from '#sepal/exception'
import {isClassifiedOutput, OPTICAL_REGRESSION_MULTIPLIER} from '#sepal/recipe/classifiedOutputs'
import {collectionType, OPTICAL, planetSource, RADAR, radarCollectionSensor, radarDataSetIssue} from '#sepal/recipe/collectionType'
import {RADAR_BACKSCATTER_SCALE, RADAR_RATIO_SCALE} from '#sepal/recipe/radar/collectionMeasures'
import {ALOS_2, radarPolarisations, radarRatioBand} from '#sepal/recipe/radar/sensors'

import {unsupportedClassifiedOutput} from './classifiedOutputRefusal.js'
import {recordRegressionPrecision} from './regressionPrecision.js'

// A caller that already holds a geometry passes it in; otherwise the recipe's aoi is resolved first, so
// the collection is only ever constructed from a real geometry.
export const getCollection$ = ({recipe, geometry, startDate, endDate, bands, allowAlos2 = false, wideRadarRatio = false}) =>
    defer(() => {
        const issue = radarDataSetIssue(recipe.model.sources?.dataSets, {allowAlos2})
        if (issue) {
            throw new ClientException(
                issue.mixed ? 'Select one radar sensor for this collection' : 'This recipe does not support ALOS-2',
                {errorCode: issue.code}
            )
        }
        return geometry ? of(geometry) : toGeometry$(recipe.model.aoi)
    }).pipe(
        switchMap(resolvedGeometry =>
            toCollection$({recipe, geometry: resolvedGeometry, startDate, endDate, bands, wideRadarRatio})
        )
    )

const toCollection$ = ({recipe, geometry, startDate: sd, endDate: ed, bands, wideRadarRatio}) => {
    const startDate = sd || recipe.model.dates.startDate
    const endDate = ed || recipe.model.dates.endDate
    const dataSets = recipe.model.sources.dataSets
    const cloudPercentageThreshold = recipe.model.sources.cloudPercentageThreshold
    const classification = recipe.model.sources.classification
    const classifiedBands = (bands || []).filter(isClassifiedOutput)
    const store = image => classifiedBands.includes('regression') && classification
        ? image.int16().addBands(image.select('regression').float(), null, true)
        : image.int16()
    const surfaceReflectance = recipe.model.options.corrections?.includes('SR')
    const brdfCorrect = recipe.model.options.corrections?.includes('BRDF')
    const calibrate = true
    const {
        brdfMultiplier, includedCloudMasking, sentinel2CloudProbabilityMaxCloudProbability, sentinel2CloudScorePlusBand, sentinel2CloudScorePlusMaxCloudProbability,
        landsatCFMaskCloudMasking, landsatCFMaskCloudShadowMasking, landsatCFMaskCirrusMasking, landsatCFMaskDilatedCloud,
        sepalCloudScoreMaxCloudProbability, holes, cloudBuffer, shadowMasking, snowMasking, orbitOverlap, tileOverlap, // Optical
        orbits, geometricCorrection, outlierRemoval, orbitNumbers, spatialSpeckleFilter, // Radar
        kernelSize, sigma, strongScattererValues, snicSize, snicCompactness,  // Radar
        multitemporalSpeckleFilter, numberOfImages, minNumberOfImages, mask, minAngle, maxAngle, minObservations, // Radar
        cloudThreshold, shadowThreshold, histogramMatching // Planet
    } = recipe.model.options

    const opticalImages = (classificationRecipe, trainingData) => {
        const collection = createOpticalCollection({
            geometry,
            dataSets: extractDataSets(dataSets),
            reflectance,
            histogramMatching,
            filters: [],
            cloudPercentageThreshold,
            cloudBuffer,
            includedCloudMasking,
            sentinel2CloudProbabilityMaxCloudProbability,
            sentinel2CloudScorePlusBand,
            sentinel2CloudScorePlusMaxCloudProbability,
            landsatCFMaskCloudMasking,
            landsatCFMaskCloudShadowMasking,
            landsatCFMaskCirrusMasking,
            landsatCFMaskDilatedCloud,
            sepalCloudScoreMaxCloudProbability,
            holes,
            shadowMasking,
            snowMasking,
            orbitOverlap,
            tileOverlap,
            panSharpen: false,
            calibrate,
            brdfCorrect,
            brdfMultiplier,
            dates: {
                seasonStart: startDate,
                seasonEnd: endDate
            }
        })

        const addClassificationBands = image => {
            if (classificationRecipe) {
                const classification = classificationRecipe.classifyImage(image, classifiedBands, trainingData)
                const regression = scale(classification.selectExisting(['regression']), OPTICAL_REGRESSION_MULTIPLIER)
                const probabilityBands = classifiedBands.filter(band => band.startsWith('probability_'))
                const probabilities = scale(classification.selectExisting(probabilityBands), 100)
                return image
                    .addBands(regression)
                    .addBands(probabilities)
            } else {
                return image
            }
        }

        const processImage = image => {
            const bandsToInclude = classificationRecipe
                ? [
                    ...bands,
                    ...['brightness', 'greenness', 'wetness', 'fourth', 'fifth', 'sixth'],
                    ...supportedIndexes()
                ]
                : bands
            const indexes = ee.Image(
                bandsToInclude.filter(band => supportedIndexes().includes(band))
                    .map(indexName => scale(calculateIndex(image, indexName), 10000))
            )
            return store(addClassificationBands(
                addTasseledCap(image, bandsToInclude)
                    .addBands(indexes, null, true)
            ).select(bands))
                .clip(geometry)
                .set('date', image.date().format('yyyy-MM-dd'))
        }

        return collection.map(processImage)
    }

    const radarImages = (classificationRecipe, trainingData) => {
        const sensor = radarCollectionSensor(dataSets)
        const polarisations = radarPolarisations(sensor)
        const [co, cross] = polarisations
        const ratioBand = radarRatioBand(co, cross)
        const withRatio = bands?.includes(ratioBand)
        const collection = createRadarCollection({
            startDate, endDate, targetDate: startDate, geometry, sensor,
            orbits, geometricCorrection, outlierRemoval, orbitNumbers, spatialSpeckleFilter,
            kernelSize, sigma, strongScattererValues, snicSize, snicCompactness, multitemporalSpeckleFilter, numberOfImages, minNumberOfImages, mask, minAngle, maxAngle, minObservations
        })

        const processImage = image => {
            if (classificationRecipe) {
                image = image.addBands(
                    classificationRecipe.classifyImage(image, classifiedBands, trainingData),
                    null, true
                )
            }
            if (withRatio) {
                // Subtracting backscatter in dB gives the power ratio in dB.
                image = image
                    .addBands(
                        image.select(co).subtract(image.select(cross)).rename(ratioBand)
                    )
            }
            const scaled = image
                .addBands(
                    scale(image.selectExisting(polarisations), RADAR_BACKSCATTER_SCALE),
                    null, true
                )
                .addBands(
                    scale(image.selectExisting([ratioBand]), RADAR_RATIO_SCALE),
                    null, true
                )
            const stored = store(scaled)
            // Ratios outside the int16 range clip beyond about 32.767 dB at this scale.
            return (withRatio && (sensor === ALOS_2 || wideRadarRatio)
                ? stored.addBands(scaled.select(ratioBand).int32(), null, true)
                : stored).set('date', image.date().format('yyyy-MM-dd'))
        }

        return collection.map(processImage)
    }

    const planetImages = (classificationRecipe, trainingData) => {
        const sources = recipe.model.sources
        const collection = createPlanetCollection({
            startDate,
            endDate,
            geometry,
            sources: {...sources, source: planetSource(sources.dataSets)},
            histogramMatching,
            cloudThreshold,
            shadowThreshold,
            cloudBuffer
        })

        const processImage = image => {
            if (classificationRecipe) {
                image = image.addBands(
                    classificationRecipe.classifyImage(image, classifiedBands, trainingData),
                    null, true
                )
            }

            const bandsToInclude = classificationRecipe
                ? [
                    ...bands,
                    ...supportedIndexes()
                ]
                : bands
            const indexes = ee.Image(
                bandsToInclude.filter(band => supportedIndexes().includes(band))
                    .map(indexName => scale(calculateIndex(image, indexName), 10000))
            )
            return store(image
                .addBands(indexes, null, true)
                .select(bands))
                .clip(geometry)
                .set('date', image.date().format('yyyy-MM-dd'))
        }
        return collection.map(processImage)
    }

    const extractDataSets = sources =>
        Object.values(sources)
            .flat()
            .map(dataSet =>
                dataSet === 'LANDSAT_TM'
                    ? ['LANDSAT_4', 'LANDSAT_5']
                    : dataSet === 'LANDSAT_TM_T2'
                        ? ['LANDSAT_4_T2', 'LANDSAT_5_T2']
                        : dataSet
            )
            .flat()

    // Each image is classified only for the outputs the request names, and only those the Classification declares it
    // provides (its bands, #sepal/recipe/type/classification): a classifier is asked only for the output modes those
    // need, and a request for one it does not provide is refused before anything is evaluated. A request naming none
    // reads nothing of the Classification.
    const classificationRecipe$ = classification && classifiedBands.length
        ? recipeRef({id: classification}).getRecipe$().pipe(
            switchMap(classificationRecipe => classificationRecipe.getBands$().pipe(
                map(declared => {
                    const unsupported = classifiedBands.filter(band => !declared.includes(band))
                    if (unsupported.length) {
                        throw unsupportedClassifiedOutput(classification, unsupported)
                    }
                    return classificationRecipe
                })
            ))
        )
        : of(null)
    const reflectance = surfaceReflectance ? 'SR' : 'TOA'

    return classificationRecipe$.pipe(
        switchMap(classificationRecipe =>
            (classificationRecipe
                ? classificationRecipe.getTrainingData$()
                : of(null)).pipe(
                map(trainingData => {
                    if (classificationRecipe && classifiedBands.includes('regression')) {
                        recordRegressionPrecision(dataSets)
                    }
                    // The branch decision is shared with the code that declares this collection's
                    // dependencies, so the two cannot disagree about which sources are actually read.
                    switch (collectionType(dataSets)) {
                        case RADAR: return radarImages(classificationRecipe, trainingData)
                        case OPTICAL: return opticalImages(classificationRecipe, trainingData)
                        default: return planetImages(classificationRecipe, trainingData)
                    }
                })
            )),
        map(collection => {
            return validateEEImageCollection({
                valid: collection.limit(1).size(),
                imageCollection: collection,
                error: {
                    userMessage: {
                        message: 'All images have been filtered out. Update the recipe to ensure at least one image is included.',
                        key: 'process.mosaic.error.noImages'
                    },
                    statusCode: 400
                }
            })
        })
    )
}

const scale = (image, factor) =>
    image.multiply(
        ee.ImageCollection(
            ee.List.repeat(ee.Image(factor), image.bandNames().size())
        ).toBands()
    )
