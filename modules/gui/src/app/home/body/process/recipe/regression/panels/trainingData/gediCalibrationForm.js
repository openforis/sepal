import {DEFAULT_GEDI_CALIBRATION, GEDI_CALIBRATED} from '#sepal/recipe/regression/gediCalibration'
import {Form} from '~/widget/form'

// The GEDI_CALIBRATED data set (#sepal/recipe/regression/gediCalibration) as its editor holds it: flat fields, and the
// calibration last run for the draft (`calibration`, {draft, diagnostics}), which Apply waits for. A calibration is
// current while the draft it ran for is the one edited: the footprint count is not part of it, as the fit does not
// depend on it.

const isCalibration = (_value, {type}) => type !== GEDI_CALIBRATED

const number = () => new Form.Field()
    .skip(isCalibration)
    .notBlank()
    .number()

export const gediCalibrationFields = {
    plotsTable: new Form.Field()
        .skip(isCalibration)
        .notBlank('process.regression.panel.trainingData.form.gediCalibration.plotsTable.required'),
    plotsValueColumn: new Form.Field()
        .skip(isCalibration)
        .notBlank('process.regression.panel.trainingData.form.gediCalibration.plotsValueColumn.required'),
    plotsDateColumn: new Form.Field(),
    fromDate: new Form.Field()
        .skip(isCalibration)
        .notBlank()
        .date('YYYY-MM-DD'),
    toDate: new Form.Field()
        .skip((value, values) => isCalibration(value, values) || !value)
        .date('YYYY-MM-DD'),
    minSensitivity: number()
        .min(0)
        .max(1),
    leafOnOnly: new Form.Field(),
    maxDistance: number()
        .greaterThan(0),
    maxElevationDifference: new Form.Field()
        .skip((value, values) => isCalibration(value, values) || value === '' || value === null || value === undefined)
        .number()
        .greaterThan(0),
    undisturbed: new Form.Field(),
    forestMask: new Form.Field(),
    response: new Form.Field()
        .skip(isCalibration)
        .notBlank(),
    predictors: new Form.Field()
        .skip(isCalibration)
        .notEmpty('process.regression.panel.trainingData.form.gediCalibration.predictors.required'),
    footprintCount: number()
        .int()
        .min(1),
    calibration: new Form.Field()
        .skip(isCalibration)
        .predicate(
            (calibration, values) => isCurrent(calibration, values) && isSufficient(calibration, values),
            'process.regression.panel.trainingData.form.gediCalibration.calibration.required'
        )
}

export const gediCalibrationValues = model => {
    const {plots = {}, gedi, matching, model: fit, footprintCount} = {...DEFAULT_GEDI_CALIBRATION, ...model}
    return {
        plotsTable: plots.eeTable,
        plotsValueColumn: plots.valueColumn,
        plotsDateColumn: plots.dateColumn || null,
        fromDate: gedi.fromDate,
        toDate: gedi.toDate,
        minSensitivity: gedi.minSensitivity,
        leafOnOnly: gedi.leafOnOnly,
        maxDistance: matching.maxDistance,
        maxElevationDifference: matching.maxElevationDifference ?? '',
        undisturbed: matching.undisturbed,
        forestMask: matching.forestMask,
        response: fit.response,
        predictors: fit.predictors,
        footprintCount,
        calibration: null
    }
}

export const gediCalibrationModel = values => ({
    dataSetId: values.dataSetId,
    name: values.name,
    type: GEDI_CALIBRATED,
    ...calibrationSettings(values),
    footprintCount: Number.parseInt(values.footprintCount)
})

export const isCurrent = (calibration, values) =>
    Boolean(calibration) && calibration.draft === draftOf(values)

// Enough pairs to fit the draft's model: a coefficient for each predictor and the constant, and two.
export const isSufficient = (calibration, values) =>
    calibration?.diagnostics?.pairs >= (values.predictors?.length || 0) + 3

export const calibrated = (values, diagnostics) => ({draft: draftOf(values), diagnostics})

const draftOf = values => JSON.stringify(calibrationSettings(values))

const calibrationSettings = values => ({
    plots: {eeTable: values.plotsTable, valueColumn: values.plotsValueColumn, dateColumn: values.plotsDateColumn || null},
    gedi: {
        fromDate: values.fromDate,
        toDate: values.toDate || null,
        minSensitivity: Number.parseFloat(values.minSensitivity),
        leafOnOnly: Boolean(values.leafOnOnly)
    },
    matching: {
        maxDistance: Number.parseFloat(values.maxDistance),
        maxElevationDifference: values.maxElevationDifference === '' || values.maxElevationDifference === null
            ? null
            : Number.parseFloat(values.maxElevationDifference),
        undisturbed: Boolean(values.undisturbed),
        forestMask: values.forestMask || null
    },
    model: {response: values.response, predictors: values.predictors || []}
})
