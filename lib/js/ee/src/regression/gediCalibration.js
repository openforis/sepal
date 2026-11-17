import ee from '#sepal/ee/ee'
import {GEDI_PREDICTORS, L2A, L2B, L4A} from '#sepal/recipe/regression/gediCalibration'

// Execution of a GEDI_CALIBRATED training data set (lib/js/shared/src/recipe/regression/gediCalibration.js), as
// Bullock et al. 2023 calibrate GEDI with a national forest inventory: each plot paired with the nearest suitable shot,
// plot values fitted to the shots' metrics by ordinary least squares, every footprint predicted with that fit. See
// docs/design/recipes/regression-gedi-calibration.md.
//
// Shots are read from the monthly rasters, one 25 m pixel a shot. Where several months hold a shot at one pixel, the
// most sensitive is taken, for the plots and the footprints alike.

const COLLECTIONS = {
    [L2A]: 'LARSE/GEDI/GEDI02_A_002_MONTHLY',
    [L2B]: 'LARSE/GEDI/GEDI02_B_002_MONTHLY',
    [L4A]: 'LARSE/GEDI/GEDI04_A_002_MONTHLY'
}
const QUALITY_FLAGS = {[L2B]: 'l2b_quality_flag', [L4A]: 'l4_quality_flag'}
const SHOT_SCALE = 25
const DEM = 'COPERNICUS/DEM/GLO30'
const FOREST_CHANGE = 'UMD/hansen/global_forest_change_2025_v1_13'
const FIRST_LOSS_YEAR = 2001
const FOLDS = 10
const SEED = 1

// The data set's footprints within `region`, at most `footprintCount` of them, each valued by the calibrated model as
// `value`. Fails, once evaluated, where fewer plots pair with a shot than the model has coefficients and two.
export const calibratedFootprints = (dataSet, region) => {
    const shots = shotImage(dataSet)
    const fit = fitted(dataSet, pairsOf(dataSet, shots))
    const footprints = shots
        .addBands(ee.Image(1).rename('stratum').updateMask(shots.select('sensitivity').mask()))
        .stratifiedSample({
            numPoints: dataSet.footprintCount,
            classBand: 'stratum',
            region,
            projection: shotProjection(region),
            seed: SEED,
            geometries: true,
            tileScale: 4
        })
        .map(footprint => footprint.set('value', fit.predict(footprint)))
    return ee.FeatureCollection(ee.Algorithms.If(fit.sufficient, footprints, failing(tooFewPairs(dataSet, fit))))
}

// What calibrating the data set finds, as an ee.Dictionary: the number of pairs; and, where they suffice, the model's
// coefficients - constant first, then each predictor in configured order - with their standard errors and t-values,
// the correction factor of its back-transform, R², RMSE and cross-validated RMSE of the back-transformed predictions,
// and the correlation of each pair of transformed predictors.
export const calibrationDiagnostics = dataSet => {
    const fit = fitted(dataSet, pairsOf(dataSet, shotImage(dataSet)))
    return ee.Dictionary(ee.Algorithms.If(
        fit.sufficient,
        ee.Dictionary(fit.diagnostics()).set('pairs', fit.pairs),
        ee.Dictionary({pairs: fit.pairs})
    ))
}

// Each plot with a value, paired with the nearest shot meeting the data set's matching rules: at the plot, its value and
// the shot's predictors. A plot without one is omitted.
export const calibrationPairs = dataSet =>
    pairsOf(dataSet, shotImage(dataSet))

// The most sensitive suitable shot at each pixel over the date range: its predictors, sensitivity, year, ground
// elevation and Hansen loss year, masked to the data set's forest where it names one.
const shotImage = ({gedi, model, matching}) => {
    const months = ee.ImageCollection(COLLECTIONS[L2A])
        .filterDate(gedi.fromDate, gedi.toDate || new Date().toISOString().slice(0, 10))
        .aggregate_array('system:time_start')
        .distinct()
    const monthly = ee.ImageCollection.fromImages(months.map(start => monthOfShots(ee.Date(start), gedi, model)))
    const shots = monthly.qualityMosaic('sensitivity')
        .addBands(elevation().rename('shot_elevation'))
        .addBands(lossYear().rename('shot_loss'))
    return matching.forestMask ? shots.updateMask(forest(matching.forestMask)) : shots
}

const monthOfShots = (start, gedi, model) => {
    const end = start.advance(1, 'month')
    const mosaic = product => ee.ImageCollection(COLLECTIONS[product]).filterDate(start, end).mosaic()
    const l2a = mosaic(L2A)
    const bands = predictorsOf(model)
    const image = [L2B, L4A]
        .filter(product => bands.some(predictor => predictor.product === product))
        .reduce(
            (image, product) => {
                const products = mosaic(product)
                return image
                    .addBands(products.select(bandsOf(bands, product)))
                    .updateMask(products.select(QUALITY_FLAGS[product]).eq(1))
            },
            l2a.select([...bandsOf(bands, L2A), 'sensitivity'])
        )
    const quality = l2a.select('quality_flag').eq(1)
        .and(l2a.select('degrade_flag').eq(0))
        .and(l2a.select('sensitivity').gte(gedi.minSensitivity))
        .and(l2a.select('sensitivity').lte(1))
        .and(gedi.leafOnOnly ? l2a.select('leaf_off_flag').eq(0) : ee.Image(1))
    return image
        .updateMask(quality)
        .addBands(ee.Image.constant(start.get('year')).toInt16().rename('shot_year'))
}

const pairsOf = (dataSet, shots) => {
    const {matching: {maxDistance, maxElevationDifference, undisturbed}} = dataSet
    const plots = plotsOf(dataSet)
    const region = plots.geometry(1).bounds(1).buffer(maxDistance + SHOT_SCALE, 1)
    const candidates = shots
        .updateMask(plots.distance(maxDistance + SHOT_SCALE).mask())
        .sample({region, projection: shotProjection(region), geometries: true, tileScale: 4})
    const filter = ee.Filter.and(
        ee.Filter.withinDistance({distance: maxDistance, leftField: '.geo', rightField: '.geo', maxError: 1}),
        ...maxElevationDifference === null
            ? []
            : [ee.Filter.maxDifference({difference: maxElevationDifference, leftField: 'plot_elevation', rightField: 'shot_elevation'})]
    )
    const predictors = predictorsOf(dataSet.model).map(({band}) => band)
    const pairs = ee.Join.saveAll({matchesKey: 'shots'}).apply(plots, candidates, filter)
        .map(plot => {
            const eligible = ee.FeatureCollection(ee.List(plot.get('shots')))
                .map(shot => shot.set({
                    distance: shot.geometry().distance(plot.geometry(), 1),
                    disturbed: undisturbed ? disturbance(plot, shot) : 0
                }))
                .filter(ee.Filter.eq('disturbed', 0))
                .sort('distance')
            return ee.Algorithms.If(
                eligible.size().gt(0),
                ee.Feature(plot.geometry(), ee.Feature(eligible.first()).toDictionary(predictors)).set('value', plot.get('value')),
                null
            )
        }, true)
    return ee.FeatureCollection(ee.Algorithms.If(plots.size().gt(0), pairs, ee.FeatureCollection([])))
}

// The table's plots with a value, at their centroids: the value, the year they were measured - the first year Hansen
// records loss for, where the data set names no date column - and their ground elevation and Hansen loss year. Outside
// the data set's forest, where it names one, a plot is omitted.
const plotsOf = ({plots: {eeTable, valueColumn, dateColumn}, matching: {forestMask}}) => {
    const plots = ee.FeatureCollection(eeTable)
        .filter(ee.Filter.notNull([valueColumn]))
        .map(plot => ee.Feature(plot.geometry().centroid(1), {
            value: ee.Number(plot.get(valueColumn)),
            plot_year: dateColumn ? yearOf(plot.get(dateColumn)) : FIRST_LOSS_YEAR
        }))
    const site = elevation().rename('plot_elevation')
        .addBands(lossYear().rename('plot_loss'))
        .addBands(forestMask ? forest(forestMask).unmask(0).rename('plot_forest') : ee.Image(1).rename('plot_forest'))
    return site.reduceRegions({collection: plots, reducer: ee.Reducer.first(), scale: 30})
        .filter(ee.Filter.and(ee.Filter.notNull(['plot_elevation']), ee.Filter.eq('plot_forest', 1)))
}

// A year, a date string or a time in milliseconds.
const yearOf = value => ee.Number(ee.Algorithms.If(
    ee.Algorithms.ObjectType(value).equals('String'),
    ee.Date(value).get('year'),
    ee.Algorithms.If(ee.Number(value).lt(10000), value, ee.Date(value).get('year'))
))

// 1 where Hansen records loss at the plot or the shot in a year from the plot's to the shot's, either way round.
const disturbance = (plot, shot) => {
    const plotYear = ee.Number(plot.get('plot_year'))
    const shotYear = ee.Number(shot.get('shot_year'))
    const from = plotYear.min(shotYear)
    const to = plotYear.max(shotYear)
    const lossWithin = loss => ee.Number(loss).gt(0)
        .and(ee.Number(loss).add(2000).gte(from))
        .and(ee.Number(loss).add(2000).lte(to))
    return lossWithin(plot.get('plot_loss')).or(lossWithin(shot.get('shot_loss')))
}

// The model fitted to the pairs by ordinary least squares, in transformed units, with what predicting from it and
// describing it takes. Pairs whose transformed values are not finite are left out.
const fitted = ({model}, allPairs) => {
    const predictors = predictorsOf(model)
    const columns = ['constant', ...predictors.map(({band}) => `x_${band}`)]
    const pairs = allPairs
        .map(pair => transformed(pair, predictors).set('y', transformedNumber(pair.get('value'), model.response, 0)))
        .filter(ee.Filter.and(...[...columns, 'y'].map(column => ee.Filter.rangeContains(column, -1e300, 1e300))))
    const count = pairs.size()
    const fit = solved(pairs, columns, model.response)
    const predict = feature => {
        const values = transformed(feature, predictors)
        const prediction = columns.reduce(
            (sum, column, index) => sum.add(ee.Number(values.get(column)).multiply(fit.coefficients.get([index, 0]))),
            ee.Number(0)
        )
        return backTransformed(prediction, model.response).multiply(fit.correctionFactor)
    }
    return {
        pairs: count,
        sufficient: count.gte(columns.length + 2),
        predict,
        diagnostics: () => ({
            ...fit.diagnostics,
            cvRmse: crossValidatedRmse(pairs, columns, model.response),
            correlations: correlations(pairs, columns.slice(1))
        })
    }
}

const solved = (pairs, columns, response) => {
    const x = asArray(pairs, columns)
    const y = asArray(pairs, ['y'])
    const values = asArray(pairs, ['value'])
    const coefficients = x.matrixSolve(y)
    const residuals = y.subtract(x.matrixMultiply(coefficients))
    const degreesOfFreedom = ee.Number(pairs.size()).subtract(columns.length)
    const variance = sumOf(residuals.pow(2)).divide(degreesOfFreedom)
    const standardErrors = x.transpose().matrixMultiply(x).matrixInverse().matrixDiagonal().multiply(variance).sqrt()
    const backTransformedPredictions = backTransformed(x.matrixMultiply(coefficients), response)
    const correctionFactor = response === 'NONE'
        ? ee.Number(1)
        : sumOf(values).divide(sumOf(backTransformedPredictions))
    const errors = backTransformedPredictions.multiply(correctionFactor).subtract(values)
    const meanValue = sumOf(values).divide(pairs.size())
    return {
        coefficients,
        correctionFactor,
        diagnostics: {
            coefficients: coefficients.project([0]).toList(),
            standardErrors: standardErrors.project([0]).toList(),
            tValues: coefficients.divide(standardErrors).project([0]).toList(),
            correctionFactor,
            r2: ee.Number(1).subtract(sumOf(errors.pow(2)).divide(sumOf(values.subtract(meanValue).pow(2)))),
            rmse: sumOf(errors.pow(2)).divide(pairs.size()).sqrt()
        }
    }
}

// The mean RMSE of back-transformed predictions over folds withheld in turn from fitting, as Bullock cross-validates.
// A fold no pair falls in is not counted.
const crossValidatedRmse = (pairs, columns, response) => {
    const folded = pairs
        .randomColumn('fold_random', SEED)
        .map(pair => pair.set('fold', ee.Number(pair.get('fold_random')).multiply(FOLDS).floor()))
    const rmses = ee.List.sequence(0, FOLDS - 1).map(fold => {
        const training = folded.filter(ee.Filter.neq('fold', fold))
        const withheld = folded.filter(ee.Filter.eq('fold', fold))
        const fit = solved(training, columns, response)
        const errors = backTransformed(asArray(withheld, columns).matrixMultiply(fit.coefficients), response)
            .multiply(fit.correctionFactor)
            .subtract(asArray(withheld, ['value']))
        return ee.Algorithms.If(withheld.size().gt(0), sumOf(errors.pow(2)).divide(withheld.size()).sqrt(), -1)
    }).removeAll([-1])
    return ee.Number(rmses.reduce(ee.Reducer.mean()))
}

const correlations = (pairs, columns) => columns.flatMap((first, index) => columns.slice(index + 1).map(second => ({
    predictors: [first.slice(2), second.slice(2)],
    correlation: pairs.reduceColumns(ee.Reducer.pearsonsCorrelation(), [first, second]).get('correlation')
})))

// The feature with each predictor transformed as `x_<band>`, and a `constant` of 1.
const transformed = (feature, predictors) => ee.Feature(feature).set(Object.fromEntries([
    ['constant', 1],
    ...predictors.map(({band, transform, offset}) => [`x_${band}`, transformedNumber(feature.get(band), transform, offset)])
]))

const transformedNumber = (value, transform, offset) => {
    const number = ee.Number(value).add(offset)
    switch (transform) {
        case 'SQRT':
            return number.sqrt()
        case 'LOG':
            return number.log()
        default:
            return number
    }
}

// An ee.Number or ee.Array of predictions in the units of the plots' values, before correction.
const backTransformed = (predictions, response) => {
    switch (response) {
        case 'SQRT':
            return predictions.max(0).pow(2)
        case 'LOG':
            return predictions.exp()
        default:
            return predictions
    }
}

// The configured predictors, with the product carrying each and the offset its transform adds.
const predictorsOf = model => model.predictors.map(({band, transform}) => ({
    ...GEDI_PREDICTORS.find(predictor => predictor.band === band),
    transform
}))

const bandsOf = (predictors, product) =>
    predictors.filter(predictor => predictor.product === product).map(({band}) => band)

// An n x columns array of the collection's values, a row a feature.
const asArray = (collection, columns) =>
    ee.Array(ee.List(collection.reduceColumns(ee.Reducer.toList().repeat(columns.length), columns).get('list'))).transpose()

const sumOf = array =>
    ee.Number(array.reduce(ee.Reducer.sum(), [0]).get([0, 0]))

// The grid of a GEDI tile covering the region's centre. Tiles are in the UTM zone they lie in, so a region spanning zones
// is sampled on the grid of one, its other shots reprojected to it.
const shotProjection = region => {
    const covering = ee.ImageCollection(COLLECTIONS[L2A]).filterBounds(ee.Geometry(region).centroid(1))
    return ee.Image(ee.Algorithms.If(covering.size().gt(0), covering.first(), ee.ImageCollection(COLLECTIONS[L2A]).first()))
        .select('rh98')
        .projection()
}

const elevation = () =>
    ee.ImageCollection(DEM).select('DEM').mosaic()

const lossYear = () =>
    ee.Image(FOREST_CHANGE).select('lossyear').unmask(0)

const forest = forestMask =>
    ee.Image(forestMask).select(0).gt(0).selfMask()

// A collection failing, once evaluated, with an error naming what only evaluation knows. Earth Engine refuses no missing
// key until asked for it: the error quoting the key carries the encoded error, decoded as encodeError's are
// (lib/js/ee/src/exception.js).
const failing = error => ee.FeatureCollection(ee.Dictionary({}).get(error))

const tooFewPairs = ({name}, fit) => ee.String('[error: {"userMessage":{"message":"')
    .cat(`GEDI calibration ${asJsonText(name)} paired `)
    .cat(ee.Number(fit.pairs).format('%d'))
    .cat(' plots with a shot, too few to fit its model.","key":"process.regression.gediCalibration.tooFewPairs","args":{"name":"')
    .cat(asJsonText(name))
    .cat('","pairs":')
    .cat(ee.Number(fit.pairs).format('%d'))
    .cat('}},"statusCode":400}]')

// A name as it stands inside a JSON string.
const asJsonText = name => JSON.stringify(String(name)).slice(1, -1)
