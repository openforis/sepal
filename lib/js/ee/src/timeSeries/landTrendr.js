import {map, of, switchMap} from 'rxjs'

import {toGeometry$} from '#sepal/ee/aoi'
import ee from '#sepal/ee/ee'
import imageFactory from '#sepal/ee/imageFactory'
import {getCollection$} from '#sepal/ee/timeSeries/collection'
import {compositeOrMasked} from '#sepal/ee/timeSeries/compositeOrMasked'
import {ClientException} from '#sepal/exception'
import {UNSUPPORTED_COLLECTION_BANDS} from '#sepal/recipe/collectionBands'
import {INVALID_RADAR_DATA_SETS, radarCollectionSensor, radarDataSetIssue} from '#sepal/recipe/collectionType'
import {RADAR_BACKSCATTER_SCALE, RADAR_RATIO_SCALE} from '#sepal/recipe/radar/collectionMeasures'
import {radarPolarisations, radarRatioBand} from '#sepal/recipe/radar/sensors'
import {annualMosaicParameters, annualMosaicRecipe, LANDTRENDR_BANDS, landTrendrDefaultOrbits, landTrendrMagnitudeThreshold, radarLandTrendrMeasures} from '#sepal/recipe/type/landTrendr'

const OUTPUT_BANDS = LANDTRENDR_BANDS.map(({name}) => name)

// -1: index naturally DECREASES with disturbance (e.g. vegetation/moisture
//     indices), so it's flipped before fitting - a rise in the fitted series
//     then always means "disturbance", matching LT-GEE's indexFlipper
//     convention. nbr/ndvi/ndmi/evi are confirmed directly from
//     https://github.com/eMapR/LT-GEE/blob/master/LandTrendr.js; the rest are
//     inferred from each index's own formula/design intent (not LT-GEE's
//     own index set, so worth double-checking if results look off).
//  1: index naturally INCREASES with disturbance (built-up/bare-surface
//     indices) - already in the right orientation, no flip needed.
const DIRECTION_BY_INDEX = {
    ndvi: -1,
    ndmi: -1,
    ndwi: -1,
    mndwi: -1,
    ndfi: -1,
    evi: -1,
    evi2: -1,
    savi: -1,
    nbr: -1,
    mvi: -1,
    kndvi: -1,
    ui: 1,
    ndbi: 1,
    ibi: 1,
    bui: 1
}

const landTrendr = (recipe, {selection: selectedBands = [], visualizationType, year} = {}) => {
    const {dates: {startYear, endYear}, sources, options} = recipe.model
    const {index, dataSets} = sources
    const sensor = radarCollectionSensor(dataSets)
    const radarMeasureAllowed = sensor && radarLandTrendrMeasures(sensor).includes(index)
    const direction = sensor ? -1 : DIRECTION_BY_INDEX[index] ?? 1
    const outputBands = selectedBands.length ? selectedBands : OUTPUT_BANDS

    const observations$ = geometry => {
        if (sensor && !radarMeasureAllowed) {
            throw new ClientException('Select a radar backscatter or ratio band for LandTrendr', {errorCode: UNSUPPORTED_COLLECTION_BANDS})
        }
        const collectionRecipe = {
            model: {
                dates: {
                    startDate: `${startYear}-01-01`,
                    endDate: `${endYear + 1}-01-01`
                },
                sources,
                options: sensor ? {...options, orbits: options?.orbits ?? landTrendrDefaultOrbits(sensor)} : options
            }
        }
        return getCollection$({recipe: collectionRecipe, geometry, bands: [index], allowAlos2: true, wideRadarRatio: true})
    }

    const annualValue = (collection, selectedYear) => {
        const withinYear = collection
            .filter(ee.Filter.calendarRange(selectedYear, selectedYear, 'year'))
            .select(index)
        const composite = compositeOrMasked(withinYear, [index])
        if (!sensor) {
            return composite
        }
        const ratio = radarRatioBand(...radarPolarisations(sensor))
        // Empty years and observed years must have the same band type for LandTrendr.
        return composite.divide(index === ratio ? RADAR_RATIO_SCALE : RADAR_BACKSCATTER_SCALE).float()
    }

    if (visualizationType === 'mosaics') {
        if (radarDataSetIssue(dataSets, {allowAlos2: true})) {
            throw new ClientException('Select one radar sensor for this collection', {errorCode: INVALID_RADAR_DATA_SETS})
        }
        const shownYear = mosaicYear(recipe, year)
        return sensor
            ? {
                getImage$: () => toGeometry$(recipe.model.aoi).pipe(
                    switchMap(geometry => observations$(geometry).pipe(
                        map(collection => annualValue(collection, shownYear).select(selectedBands.length ? selectedBands : [index]).clip(geometry))
                    ))
                ),
                getBands$: () => of(radarMeasureAllowed ? [index] : []),
                getGeometry$: () => toGeometry$(recipe.model.aoi)
            }
            : imageFactory(annualMosaicRecipe(recipe, shownYear), {selection: selectedBands})
    }

    const timeSeries$ = geometry => observations$(geometry).pipe(
        map(collection => ee.ImageCollection(
            ee.List.sequence(startYear, endYear).map(year =>
                annualValue(collection, ee.Number(year))
                    .multiply(direction)
                    .rename(index)
                    .set('system:time_start', ee.Date.fromYMD(year, 7, 1).millis())
            )
        ).sort('system:time_start'))
    )

    // Runs the built-in LandTrendr algorithm. Its 'LandTrendr' output band is
    // a per-pixel array with 4 rows (year, raw value, fitted value, isVertex)
    // and one column per input year - the standard LT-GEE array convention.
    const fit$ = geometry => timeSeries$(geometry).pipe(
        map(timeSeries => {
            const {
                maxSegments, spikeThreshold, vertexCountOvershoot, preventOneYearRecovery,
                recoveryThreshold, pvalThreshold, bestModelProportion, minObservationsNeeded
            } = recipe.model.landTrendrOptions
            return ee.Algorithms.TemporalSegmentation.LandTrendr({
                timeSeries,
                maxSegments,
                spikeThreshold,
                vertexCountOvershoot,
                preventOneYearRecovery,
                recoveryThreshold,
                pvalThreshold,
                bestModelProportion,
                minObservationsNeeded
            })
        })
    )

    // Ranks segments by change magnitude according to changeDirection:
    // - LOSS: only segments that increased in the direction-normalized
    //   series (a real loss/disturbance) are eligible.
    // - GAIN: only segments that decreased (recovery/gain) are eligible.
    // - GREATEST (default): any segment is eligible, ranked by absolute
    //   magnitude regardless of direction.
    // Non-eligible segments are substituted with a sentinel rather than
    // filtered out (arrayMask would shrink the array to zero length for any
    // pixel with no eligible segment - common, since most pixels have no
    // disturbance - and arrayGet throws on an empty array instead of
    // returning masked/no-data).
    const rankChangeMagnitude = (magnitude, changeDirection) => {
        if (changeDirection === 'LOSS') {
            const isEligible = magnitude.gt(0)
            const hasEligible = isEligible.arrayReduce(ee.Reducer.max(), [1]).arrayGet([0, 0])
            // Image.where() doesn't accept an array-valued test image, so
            // substitute the sentinel with plain arithmetic instead.
            const ranking = magnitude.multiply(isEligible).add(isEligible.not().multiply(-1e9))
            return {hasEligible, ranking}
        }
        if (changeDirection === 'GAIN') {
            const isEligible = magnitude.lt(0)
            const hasEligible = isEligible.arrayReduce(ee.Reducer.max(), [1]).arrayGet([0, 0])
            const ranking = magnitude.abs().multiply(isEligible).add(isEligible.not().multiply(-1e9))
            return {hasEligible, ranking}
        }
        return {
            hasEligible: magnitude.arrayLength(1).gt(0),
            ranking: magnitude.abs()
        }
    }

    // Reduces the vertex/segment array down to a single change segment,
    // using the vertex-masking technique from the LT-GEE guide
    // (https://emapr.github.io/LT-GEE/working-with-outputs.html).
    const toChangeMap = ltResult => {
        const lt = ee.Image(ltResult).select('LandTrendr')
        const vertexMask = lt.arraySlice(0, 3, 4)
        const vertices = lt.arrayMask(vertexMask)

        const left = vertices.arraySlice(1, 0, -1)
        const right = vertices.arraySlice(1, 1)

        const startYear = left.arraySlice(0, 0, 1)
        const endYear = right.arraySlice(0, 0, 1)
        const startValue = left.arraySlice(0, 2, 3)
        const endValue = right.arraySlice(0, 2, 3)

        // A loss/disturbance shows as an increase, a gain/recovery as a
        // decrease, in the direction-normalized series.
        const magnitude = endValue.subtract(startValue)
        const duration = endYear.subtract(startYear)
        // 'year' comes from system:time_start, so it's a fractional year (our
        // composites are stamped to July 1st) - startYear is e.g. 2006.4986,
        // not 2006. LT-GEE's own getChangeMap truncates this the same way
        // (startYear.add(1).toInt16()) - without it, yod renders as a
        // fractional value instead of a whole calendar year.
        const yod = startYear.add(1).toInt16()

        const {changeDirection} = recipe.model.landTrendrOptions
        const {value: minMagnitude} = landTrendrMagnitudeThreshold(recipe.model)
        const {hasEligible, ranking} = rankChangeMagnitude(magnitude, changeDirection)

        const maxRanking = ranking.arrayReduce(ee.Reducer.max(), [1]).arrayGet([0, 0])
        const isGreatest = ranking.eq(maxRanking)

        const pick = (array, name) => array.arrayMask(isGreatest).arrayGet([0, 0]).rename(name)

        // `ranking` is already an absolute change-size measure in all three
        // changeDirection modes (see rankChangeMagnitude), so its max is the
        // winning segment's magnitude regardless of mode - comparing it
        // against minMagnitude here masks out pixels whose greatest change
        // is too small (or exactly 0, e.g. a perfectly flat/stable fit) to
        // be reported as a real disturbance.
        const isSignificant = maxRanking.gt(minMagnitude)

        // Radar reports a signed difference in dB. Optical keeps its loss-positive convention.
        const signedMagnitude = pick(magnitude, 'mag')
        const mag = sensor ? signedMagnitude.multiply(direction) : signedMagnitude
        // Per-pixel RMSE of the LandTrendr fit, in the same units as mag.
        // sig expresses the magnitude as a multiple of that fit error - a
        // change smaller than the noise the model couldn't explain (sig < 1)
        // is unlikely to be real. ee divide() yields 0 for rmse == 0.
        const rmse = ee.Image(ltResult).select('rmse')
        const sig = mag.abs().divide(rmse).rename('sig')
        return mag
            .addBands(pick(yod, 'yod'))
            .addBands(pick(duration, 'dur'))
            .addBands(pick(startValue, 'preval').multiply(direction))
            .addBands(pick(endValue, 'postval').multiply(direction))
            .addBands(rmse)
            .addBands(sig)
            .updateMask(hasEligible.and(isSignificant))
    }

    return {
        getImage$: () => toGeometry$(recipe.model.aoi).pipe(
            switchMap(geometry => fit$(geometry).pipe(
                map(ltResult => toChangeMap(ltResult)
                    .select(outputBands)
                    .clip(geometry)
                )
            ))
        ),
        // Used only for pixel-level charting - exposes the raw year/value/vertex array,
        // un-flipping the raw/fitted rows back to original index units for display.
        getSegments$: () => toGeometry$(recipe.model.aoi).pipe(
            switchMap(geometry => fit$(geometry).pipe(
                map(ltResult => {
                    const lt = ee.Image(ltResult).select('LandTrendr')
                    const year = lt.arraySlice(0, 0, 1)
                    const raw = lt.arraySlice(0, 1, 2).multiply(direction)
                    const fitted = lt.arraySlice(0, 2, 3).multiply(direction)
                    const isVertex = lt.arraySlice(0, 3, 4)
                    const unflipped = year.arrayCat(raw, 0).arrayCat(fitted, 0).arrayCat(isVertex, 0).rename('LandTrendr')
                    return unflipped.addBands(ee.Image(ltResult).select('rmse'))
                })
            ))
        ),
        getBands$: () => of(OUTPUT_BANDS),
        getGeometry$: () => toGeometry$(recipe.model.aoi)
    }
}

// Built and checked by the rule its map product is described by, so the mosaic shown is the one described.
const mosaicYear = (recipe, year) => {
    const {parameters, diagnostics} = annualMosaicParameters(recipe, {year})
    if (diagnostics) {
        throw new Error(`A LandTrendr annual mosaic shows an integer year, got: ${JSON.stringify(year)}`)
    }
    return parameters.year
}

export default landTrendr
