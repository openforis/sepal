import {isBlank} from '../source/extract.js'

// A Regression training data set whose points are GEDI footprints, valued by a biomass model fitted to field plots
// (lib/js/ee/src/regression/gediCalibration.js). The method is Bullock et al. 2023's: each plot is paired with the
// nearest suitable GEDI shot, plot values are fitted to the shots' metrics by ordinary least squares, and every
// footprint is predicted with that model. Its editor calibrates the settings and stores the footprints it values as
// `referenceData`, which execution trains on as it does any stored points: the plot table is not read when the recipe
// runs. See docs/design/recipes/regression-gedi-calibration.md.

export const GEDI_CALIBRATED = 'GEDI_CALIBRATED'

export const L2A = 'L2A'
export const L2B = 'L2B'
export const L4A = 'L4A'

// The shot metrics a model may predict from, by the product carrying them. Relative heights are offset by 100 m, whatever
// their transform, so a negative height still has one, as GEDI L4A and Bullock offset them: published coefficients
// apply as they stand.
export const GEDI_PREDICTORS = [
    ...Array.from({length: 101}, (_, percentile) => ({band: `rh${percentile}`, product: L2A, offset: 100})),
    {band: 'cover', product: L2B, offset: 0},
    {band: 'pai', product: L2B, offset: 0},
    {band: 'fhd_normal', product: L2B, offset: 0},
    {band: 'agbd', product: L4A, offset: 0}
]

export const TRANSFORMS = ['NONE', 'SQRT', 'LOG']

export const GEDI_FIRST_DATE = '2019-03-25'

// Bullock's matching rules and selected model.
export const DEFAULT_GEDI_CALIBRATION = {
    gedi: {fromDate: GEDI_FIRST_DATE, toDate: null, minSensitivity: 0.95, leafOnOnly: true},
    matching: {maxDistance: 200, maxElevationDifference: 2, undisturbed: true, forestMask: null},
    model: {
        response: 'SQRT',
        predictors: [
            {band: 'rh5', transform: 'NONE'},
            {band: 'rh45', transform: 'SQRT'},
            {band: 'rh91', transform: 'SQRT'}
        ]
    },
    footprintCount: 5000
}

export const isGediCalibrated = dataSet =>
    dataSet?.type === GEDI_CALIBRATED

// Whether it names what calibrating needs: a plot table, the column valuing its plots and a predictor. Whether any plot
// pairs with a shot is not known from the configuration.
export const isCalibrationConfigured = dataSet =>
    isGediCalibrated(dataSet)
        && !isBlank(dataSet.plots?.eeTable)
        && !isBlank(dataSet.plots?.valueColumn)
        && Array.isArray(dataSet.model?.predictors)
        && dataSet.model.predictors.length > 0

// The settings calibrating cannot run on, each by its path in the data set.
export const calibrationProblems = dataSet => {
    const {gedi = {}, matching = {}, model = {}, footprintCount} = dataSet
    const predictors = Array.isArray(model.predictors) ? model.predictors : []
    const bands = predictors.map(({band} = {}) => band)
    return [
        ...!TRANSFORMS.includes(model.response) ? [['model', 'response']] : [],
        ...predictors.flatMap(({band, transform} = {}, index) =>
            !GEDI_PREDICTORS.some(predictor => predictor.band === band)
            || !TRANSFORMS.includes(transform)
            || bands.indexOf(band) !== index
                ? [['model', 'predictors', index]]
                : []),
        ...!isFraction(gedi.minSensitivity) ? [['gedi', 'minSensitivity']] : [],
        ...!isPositive(matching.maxDistance) ? [['matching', 'maxDistance']] : [],
        ...matching.maxElevationDifference !== null && !isPositive(matching.maxElevationDifference)
            ? [['matching', 'maxElevationDifference']]
            : [],
        ...!Number.isInteger(footprintCount) || footprintCount < 1 ? [['footprintCount']] : []
    ]
}

const isFraction = value =>
    typeof value === 'number' && value >= 0 && value <= 1

const isPositive = value =>
    typeof value === 'number' && value > 0
