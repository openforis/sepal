import assert from 'node:assert/strict'
import {beforeEach, describe, it, mock} from 'node:test'

import {firstValueFrom, of} from 'rxjs'

// A Regression trains on the GEDI footprints its GEDI_CALIBRATED data sets value, beside the points its other data sets
// store, and a Regression reusing its training data samples them too. The footprints are taken within its first input
// image. Calibration itself (#sepal/ee/regression/gediCalibration) and Earth Engine are stand-ins that record which
// points are sampled.

const state = {}

describe('a Regression calibrating GEDI with field plots', () => {
    it('trains on the footprints its calibration values within its first input image, beside the points it stores', async () => {
        const model = modelOf([storedPlots(), calibratedGedi('d-2')])

        await firstValueFrom((await regressionOf(model)).getTrainingData$())

        assert.deepEqual(state.sampled, [{stored: [STORED_POINT]}, {footprintsOf: 'd-2', within: FIRST_INPUT_GEOMETRY}])
    })

    it('trains on the footprints of each calibration, in configured order', async () => {
        const model = modelOf([calibratedGedi('d-1'), calibratedGedi('d-2')])

        await firstValueFrom((await regressionOf(model)).getTrainingData$())

        assert.deepEqual(state.sampled, [
            {stored: []},
            {footprintsOf: 'd-1', within: FIRST_INPUT_GEOMETRY},
            {footprintsOf: 'd-2', within: FIRST_INPUT_GEOMETRY}
        ])
    })

    it('has a Regression reusing its training data sample its footprints, though it stores no point', async () => {
        const model = modelOf([calibratedGedi('d-2')])

        await firstValueFrom((await regressionOf(model)).getSamples$(DEFINITION))

        assert.deepEqual(state.sampled, [{stored: []}, {footprintsOf: 'd-2', within: FIRST_INPUT_GEOMETRY}])
    })
})

const STORED_POINT = {x: 9.71, y: 4.05, value: 212.4}
const FIRST_INPUT_GEOMETRY = 'first input geometry'
const DEFINITION = {inputs: [], auxiliaryImagery: []}

const storedPlots = () => ({dataSetId: 'd-1', name: 'plots', type: 'EE_TABLE', referenceData: [STORED_POINT]})

const calibratedGedi = dataSetId => ({
    dataSetId,
    name: `GEDI ${dataSetId}`,
    type: 'GEDI_CALIBRATED',
    plots: {eeTable: 'users/x/nfi_plots', valueColumn: 'agbd', dateColumn: null},
    model: {response: 'SQRT', predictors: [{band: 'rh98', transform: 'SQRT'}]},
    footprintCount: 100
})

const modelOf = dataSets => ({
    inputImagery: {images: [{imageId: 'i-1', type: 'ASSET', id: 'users/x/input', bandSetSpecs: []}]},
    trainingData: {dataSets},
    auxiliaryImagery: [],
    classifier: {type: 'RANDOM_FOREST'}
})

const regressionOf = async model => {
    const {default: regression} = await import('#sepal/ee/regression/regression')
    return regression({model})
}

// A collection is described by what it holds: the points stored, then each collection merged into it.
class FeatureCollection {
    constructor(members) {
        this.members = members
    }

    merge(other) {
        return new FeatureCollection([...this.members, ...other.members])
    }

    filterBounds() {
        return this
    }

    flatten() {
        return this
    }

    set() {
        return this
    }
}

const image = {
    bandNames: () => ['red'],
    geometry: () => 'image geometry',
    sampleRegions: ({collection}) => {
        state.sampled = collection.members
        return new FeatureCollection([])
    }
}

mock.module('#sepal/ee/ee', {
    exports: {
        default: {
            Feature: (point, properties) => ({...point, ...properties}),
            Geometry: {Point: ([x, y]) => ({x, y})},
            // The points a recipe stores, or the training data sets it flattens into one.
            FeatureCollection: features => features.some(feature => feature instanceof FeatureCollection)
                ? new FeatureCollection([])
                : new FeatureCollection([{stored: features}]),
            Image: () => image
        }
    }
})
mock.module('#sepal/ee/classification/features', {
    exports: {
        addCovariates: () => image,
        featureDefinition: () => DEFINITION,
        definedFeatures: () => image,
        samplingProjection: () => 'projection'
    }
})
mock.module('#sepal/ee/imageFactory', {
    exports: {default: () => ({getImage$: () => of(image), getGeometry$: () => of(FIRST_INPUT_GEOMETRY)})}
})
mock.module('#sepal/ee/recipeRef', {exports: {default: () => assert.fail('read a recipe')}})
mock.module('#sepal/ee/regression/gediCalibration', {
    exports: {
        calibratedFootprints: ({dataSetId}, region) => new FeatureCollection([{footprintsOf: dataSetId, within: region}])
    }
})

beforeEach(() => {
    state.sampled = null
})
