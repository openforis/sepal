import ee from '#sepal/ee/ee'
import {GEDI_PREDICTORS, L2A, L2B, L4A} from '#sepal/recipe/regression/gediCalibration'

// Calibrating a GEDI_CALIBRATED training data set (lib/js/shared/src/recipe/regression/gediCalibration.js) for its
// editor, as Bullock et al. 2023 calibrate GEDI with a national forest inventory: each plot paired with the nearest
// suitable shot, plot values fitted to the shots' metrics by ordinary least squares, every footprint predicted with
// that fit. The editor stores the footprints as the data set's points. See
// docs/design/recipes/regression-gedi-calibration.md.
//
// Shots are read from the monthly rasters, one 25 m pixel a shot. Where several months hold a shot at one pixel, the
// most sensitive is taken, for the plots and the footprints alike. Shots are only ever sampled over small areas - within
// reach of each plot, and in clusters across the region footprints are taken from - as sampling every pixel of a
// national extent at 25 m does not finish.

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
// Footprints are taken from randomly placed clusters of this radius, enough of them to expect the footprint count.
const CLUSTER_RADIUS = 2500
const FOOTPRINTS_PER_CLUSTER = 5
const MAX_CLUSTERS = 2000

// The data set's footprints within `region`, at most `footprintCount` of them, each valued by the calibrated model as
// `value`. Fails, once evaluated, where fewer plots pair with a shot than the model has coefficients and two.
export const calibratedFootprints = (dataSet, region) => {
    const shots = shotImage(dataSet)
    const fit = fitted(dataSet, pairsOf(dataSet, shots))
    const footprints = clusteredShots(shots, region, dataSet.footprintCount)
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

// Each plot's shots are sampled within its own reach only.
const pairsOf = (dataSet, shots) => {
    const {matching: {maxDistance, maxElevationDifference, undisturbed}} = dataSet
    const plots = plotsOf(dataSet)
    const projection = shotProjection(plots.geometry(1).bounds(1))
    const predictors = predictorsOf(dataSet.model).map(({band}) => band)
    const rules = ee.Filter.and(
        ee.Filter.lte('distance', maxDistance),
        ee.Filter.eq('disturbed', 0),
        ...maxElevationDifference === null ? [] : [ee.Filter.lte('elevation_difference', maxElevationDifference)]
    )
    const pairs = plots.map(plot => {
        const eligible = shots
            .sample({region: plot.geometry().buffer(maxDistance + SHOT_SCALE, 1), projection, geometries: true})
            .map(shot => shot.set({
                distance: shot.geometry().distance(plot.geometry(), 1),
                elevation_difference: ee.Number(shot.get('shot_elevation')).subtract(plot.get('plot_elevation')).abs(),
                disturbed: undisturbed ? disturbance(plot, shot) : 0
            }))
            .filter(rules)
            .sort('distance')
        return ee.Algorithms.If(
            eligible.size().gt(0),
            ee.Feature(plot.geometry(), ee.Feature(eligible.first()).toDictionary(predictors)).set('value', plot.get('value')),
            null
        )
    }, true)
    return ee.FeatureCollection(ee.Algorithms.If(plots.size().gt(0), pairs, ee.FeatureCollection([])))
}

// At most `count` shots within the region, drawn at random from the shots of clusters placed at random in it: a cluster
// sample, as sampling every pixel of a large region does not finish. Fewer where clusters hold fewer shots.
const clusteredShots = (shots, region, count) => {
    const clusters = Math.min(MAX_CLUSTERS, Math.max(1, Math.ceil(count / FOOTPRINTS_PER_CLUSTER)))
    const projection = shotProjection(region)
    return ee.FeatureCollection.randomPoints({region, points: clusters, seed: SEED, maxError: 1})
        .map(centre => shots.sample({region: centre.geometry().buffer(CLUSTER_RADIUS, 1), projection, geometries: true}))
        .flatten()
        .randomColumn('footprint_random', SEED)
        .sort('footprint_random')
        .limit(count)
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
// describing it takes. Pairs whose transformed values are not finite are left out. The pairs are read once, into one
// array, and everything else is computed of that array: reading the collection again would pair the plots again.
const fitted = ({model}, allPairs) => {
    const predictors = predictorsOf(model)
    const columns = ['constant', ...predictors.map(({band}) => `x_${band}`)]
    const width = columns.length
    const lists = ee.List(allPairs
        .map(pair => transformed(pair, predictors).set('y', transformedNumber(pair.get('value'), model.response, 0)))
        .filter(ee.Filter.and(...[...columns, 'y'].map(column => ee.Filter.rangeContains(column, -1e300, 1e300))))
        .randomColumn('fold_random', SEED)
        .reduceColumns(ee.Reducer.toList().repeat(width + 3), [...columns, 'y', 'value', 'fold_random'])
        .get('list'))
    const count = ee.List(lists.get(0)).size()
    const table = ee.Array(lists).transpose()
    const x = table.slice(1, 0, width)
    const y = table.slice(1, width, width + 1)
    const values = table.slice(1, width + 1, width + 2)
    const folds = table.slice(1, width + 2, width + 3).multiply(FOLDS).floor()
    const fit = solved(x, y, values, model.response)
    const predict = feature => {
        const transformedFeature = transformed(feature, predictors)
        const prediction = columns.reduce(
            (sum, column, index) => sum.add(ee.Number(transformedFeature.get(column)).multiply(fit.coefficients.get([index, 0]))),
            ee.Number(0)
        )
        return backTransformed(prediction, model.response).multiply(fit.correctionFactor)
    }
    return {
        pairs: count,
        sufficient: count.gte(width + 2),
        predict,
        diagnostics: () => ({
            ...fit.diagnostics,
            cvRmse: crossValidatedRmse(x, y, values, folds, model.response),
            correlations: correlations(x, predictors)
        })
    }
}

// The fit of y to x, n x 1 and n x columns arrays, and what describes it in the units of `values`.
const solved = (x, y, values, response) => {
    const count = ee.Number(x.length().get([0]))
    const coefficients = x.matrixSolve(y)
    const residuals = y.subtract(x.matrixMultiply(coefficients))
    const variance = sumOf(residuals.pow(2)).divide(count.subtract(ee.Number(x.length().get([1]))))
    const standardErrors = x.transpose().matrixMultiply(x).matrixInverse().matrixDiagonal().multiply(variance).sqrt()
    const backTransformedPredictions = backTransformed(x.matrixMultiply(coefficients), response)
    const correctionFactor = correctionFactorOf(values, backTransformedPredictions, response)
    const errors = backTransformedPredictions.multiply(correctionFactor).subtract(values)
    const meanValue = sumOf(values).divide(count)
    return {
        coefficients,
        correctionFactor,
        diagnostics: {
            coefficients: coefficients.project([0]).toList(),
            standardErrors: standardErrors.project([0]).toList(),
            tValues: coefficients.divide(standardErrors).project([0]).toList(),
            correctionFactor,
            r2: ee.Number(1).subtract(sumOf(errors.pow(2)).divide(sumOf(values.subtract(meanValue).pow(2)))),
            rmse: sumOf(errors.pow(2)).divide(count).sqrt()
        }
    }
}

// The ratio of the values to their back-transformed predictions, as Snowdon corrects a back-transform: 1 untransformed.
const correctionFactorOf = (values, backTransformedPredictions, response) => response === 'NONE'
    ? ee.Number(1)
    : sumOf(values).divide(sumOf(backTransformedPredictions))

// The mean RMSE of back-transformed predictions over folds withheld in turn from fitting, as Bullock cross-validates.
// A fold is withheld by zeroing its rows, which least squares then fits nothing of. A fold no pair falls in is not
// counted.
const crossValidatedRmse = (x, y, values, folds, response) => {
    const columns = ee.Number(x.length().get([1]))
    const rmses = ee.List.sequence(0, FOLDS - 1).map(fold => {
        const withheld = folds.eq(ee.Number(fold))
        const kept = ee.Array(1).subtract(withheld)
        const coefficients = x.multiply(kept.repeat(1, columns)).matrixSolve(y.multiply(kept))
        const predictions = backTransformed(x.matrixMultiply(coefficients), response)
        const correctionFactor = correctionFactorOf(values.multiply(kept), predictions.multiply(kept), response)
        const errors = predictions.multiply(correctionFactor).subtract(values).multiply(withheld)
        const count = sumOf(withheld)
        return ee.Algorithms.If(count.gt(0), sumOf(errors.pow(2)).divide(count).sqrt(), -1)
    }).removeAll([-1])
    return ee.Number(rmses.reduce(ee.Reducer.mean()))
}

// Pearson's correlation of each pair of transformed predictors, the columns of x after its constant.
const correlations = (x, predictors) => predictors.flatMap((first, i) => predictors.slice(i + 1).map((second, j) => {
    const centred = column => {
        const values = x.slice(1, column, column + 1)
        return values.subtract(sumOf(values).divide(ee.Number(values.length().get([0]))))
    }
    const a = centred(i + 1)
    const b = centred(i + j + 2)
    return {
        predictors: [first.band, second.band],
        correlation: sumOf(a.multiply(b)).divide(sumOf(a.pow(2)).multiply(sumOf(b.pow(2))).sqrt())
    }
}))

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
