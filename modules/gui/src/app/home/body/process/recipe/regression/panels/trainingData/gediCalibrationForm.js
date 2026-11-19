import {DEFAULT_GEDI_CALIBRATION, GEDI_CALIBRATED} from '#sepal/recipe/regression/gediCalibration'
import {Form} from '~/widget/form'

// The GEDI_CALIBRATED data set (#sepal/recipe/regression/gediCalibration) as its editor holds it: flat fields, the
// calibration last run for the draft (`calibration`, {draft, diagnostics}), and the footprints valued with it
// (`footprints`, {draft, referenceData}), which Apply waits for and stores as the data set's points. A calibration is
// current while the draft it ran for is the one edited, the footprint count aside, as the fit does not depend on it;
// footprints are current while their draft, footprint count included, is.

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
    calibration: new Form.Field(),
    footprints: new Form.Field()
        .skip(isCalibration)
        .predicate(
            (footprints, values) => hasFootprints(footprints, values),
            'process.regression.panel.trainingData.form.gediCalibration.footprints.required'
        )
}

export const gediCalibrationValues = model => {
    const {plots = {}, gedi, matching, model: fit, footprintCount, referenceData} = {...DEFAULT_GEDI_CALIBRATION, ...model}
    const values = {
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
    return {
        ...values,
        footprints: referenceData?.length ? valuedFootprints(values, referenceData) : null
    }
}

export const gediCalibrationModel = values => ({
    ...gediCalibrationDraft(values),
    referenceData: hasFootprints(values.footprints, values) ? values.footprints.referenceData : []
})

// The data set as edited, without the footprints valued for it: what calibrating and valuing footprints take.
export const gediCalibrationDraft = values => ({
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

export const isCurrentFootprints = (footprints, values) =>
    Boolean(footprints) && footprints.draft === footprintsDraftOf(values)

export const hasFootprints = (footprints, values) =>
    isCurrentFootprints(footprints, values) && footprints.referenceData.length > 0

export const valuedFootprints = (values, referenceData) => ({draft: footprintsDraftOf(values), referenceData})

export const footprintsDraftOf = values =>
    JSON.stringify({...calibrationSettings(values), footprintCount: Number.parseInt(values.footprintCount)})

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
