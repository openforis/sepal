import ee from '#sepal/ee/ee'
import {ALOS_2, radarPolarisations, SENTINEL_1} from '#sepal/recipe/radar/sensors'

import {compose} from '../functional.js'
import {alos2Collection} from './alos2Collection.js'
import {addDateBands} from './dateBands.js'
import {addHarmonicBands, addHarmonics} from './harmonics.js'
import {handleOrbitOverlap} from './orbitOverlap.js'
import {removeOutliers} from './outiers.js'
import {maskSentinel1Border} from './sentinel1BorderMask.js'
import {sentinel1Collection} from './sentinel1Collection.js'
import {correctSentinel1Terrain} from './sentinel1TerrainCorrection.js'
import {applySpeckleFilter} from './speckleFilter.js'
import {createSpeckleStatsCollection} from './speckleStats.js'

const createCollection = ({
    startDate,
    endDate,
    targetDate,
    geometry,
    sensor = SENTINEL_1,
    orbits = ['ASCENDING'],
    geometricCorrection = 'ELLIPSOID',
    outlierRemoval = 'NONE',
    orbitNumbers = 'ALL',
    spatialSpeckleFilter = 'NONE',
    kernelSize = 5,
    sigma = 0.9,
    strongScatterers = 'RETAIN',
    strongScattererValues = [0, -5],
    snicSize = 3,
    snicCompactness = 0.15,
    multitemporalSpeckleFilter = 'NONE',
    numberOfImages = 10,
    minNumberOfImages = 0,
    mask = ['SIDES', 'FIRST_LAST'],
    minAngle = 30.88,
    maxAngle = 45.35,
    minObservations = 1,
    harmonicDependents = [],
    fit = false,
    beforeGeometricCorrection = image => image,
    afterDbConversion = image => image

}) => {
    const bandNames = radarPolarisations(sensor)
    const isAlos2 = sensor === ALOS_2
    const collection = radarCollection({sensor, geometry, orbits, bandNames})
    const spatialSpeckleFilterOptions = {
        spatialSpeckleFilter,
        kernelSize,
        sigma,
        strongScatterers,
        strongScattererValues,
        snicSize,
        snicCompactness,
    }
    const applyMultitemporalSpeckleFilter = multitemporalSpeckleFilter && multitemporalSpeckleFilter !== 'NONE'
        && spatialSpeckleFilter && spatialSpeckleFilter !== 'NONE'
    var speckleStatsCollection = applyMultitemporalSpeckleFilter
        ? createSpeckleStatsCollection({
            collection,
            startDate,
            endDate,
            orbits,
            spatialSpeckleFilterOptions,
            multitemporalSpeckleFilter,
            numberOfImages,
            minNumberOfImages,
            bandNames
        })
        : null
    return compose(
        collection.filterDate(startDate, endDate),
        preProcessCollection(),
        handleOrbitOverlap({orbitNumbers, orbits}),
        removeOutliers({outlierRemoval, bandNames}),
        maskTooFewObservations(),
        addHarmonics({geometry, harmonicDependents, fit}),
    ).set('speckleStatsCollection', speckleStatsCollection)

    function preProcessCollection() {
        return collection => collection
            .map(image => compose(
                image,
                resample(),
                !isAlos2 && maskSentinel1Border({mask, minAngle, maxAngle}),
                applySpeckleFilter({spatialSpeckleFilterOptions, multitemporalSpeckleFilter, speckleStatsCollection, bandNames}),
                addDateBands({targetDate}),
                addOrbitBand(),
                beforeGeometricCorrection,
                !isAlos2 && applySentinel1GeometricCorrection(image.select(bandNames[0]).projection()),
                addHarmonicBands({harmonicDependents}),
                toDb(),
                afterDbConversion,
                cast(),
            ))
    }

    function resample() {
        return image => image
            .resample()
            .updateMask(image.mask())

    }

    function maskTooFewObservations() {
        return collection => {
            if (minObservations <= 1) {
                return collection
            }
            const count = collection.select(0).reduce(ee.Reducer.count())
            return collection.map(image => image
                .updateMask(
                    count.gte(minObservations)
                )
            )
        }
    }
    
    function applySentinel1GeometricCorrection(projection) {
        return image => {
            const correction = {
                ELLIPSOID: sentinel1EllipsoidCorrection,
                TERRAIN: correctSentinel1Terrain
            }[geometricCorrection]
            return correction
                ? image.addBands(
                    correction(image, null, bandNames, projection), null, true
                )
                : image
        }
    }

    function sentinel1EllipsoidCorrection(image) {
        const gamma0 = image.expression('i/(cos(angle * pi / 180))', {
            'i': image.select(bandNames),
            'angle': image.select('angle'),
            'pi': Math.PI
        })
        return gamma0
    }

    function addOrbitBand() {
        return image => image.addBands(
            ee.Image(image.getNumber('relativeOrbitNumber_start')).int16().rename('orbit')
                .updateMask(image.mask().reduce(ee.Reducer.min()))
        )
    }
    
    function toDb() {
        return image =>
            image.addBands(
                image.select(bandNames).log10().multiply(10), null, true
            )
    }

    function cast() {
        const intBandFilter = ee.Filter.inList('item', ['orbit', 'daysFromTarget', 'dayOfYear', 'unixTimeDays'])
        return image => image
            .select(image.bandNames().filter(intBandFilter.not()))
            .float()
            .addBands(image
                .select(image.bandNames().filter(intBandFilter))
                .int16()
            )
    }
}

const radarCollection = ({sensor, geometry, orbits, bandNames}) => {
    const readCollection = sensor === ALOS_2 ? alos2Collection : sentinel1Collection
    return readCollection({geometry, orbits, bandNames})
}

export const hasRadarImagery = ({sensor, geometry, startDate, endDate, orbits = ['ASCENDING']}) =>
    radarCollection({sensor, geometry, orbits, bandNames: radarPolarisations(sensor)})
        .filterDate(startDate, endDate)
        .isEmpty()
        .not()

export {createCollection}
