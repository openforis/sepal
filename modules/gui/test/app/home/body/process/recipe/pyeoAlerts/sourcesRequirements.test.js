import {describe, expect, it} from 'vitest'

import {UNSUPPLIED_CLASSIFIER_INPUTS} from '#sepal/recipe/classifierInputs'
import {MISSING_ROLE} from '#sepal/recipe/output/diagnostic'
import {NO_CHANGE_CLASSES, UNAVAILABLE_GATE_INDEX} from '#sepal/recipe/type/pyeoAlerts'
import {maskRequirements} from '~/app/home/body/process/recipe/masking/maskRequirements'
import {IMAGE_OUTPUT} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {sourcesRequirements} from '~/app/home/body/process/recipe/pyeoAlerts/sourcesRequirements'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {readSourceRequirements, requestGateOf} from '~/app/home/body/process/recipe/requirements/sourceRequirements'

// These are the declarations read in production. The Sources UI tests exercise their registration and presentation.
const types = {
    PYEO_ALERTS: {sourceRequirements: sourcesRequirements},
    MASKING: {sourceRequirements: maskRequirements}
}
const recipeTypeOf = type => types[type]

describe('a PyEO Alerts whose Sources lack what it detects change with', () => {
    it.each([
        ['no classification', {classification: undefined}, 'classification', MISSING_ROLE],
        ['no class to detect change from', {changeFromClasses: []}, 'changeFromClasses', NO_CHANGE_CLASSES],
        ['no class to detect change to', {changeToClasses: []}, 'changeToClasses', NO_CHANGE_CLASSES]
    ])('locates %s at Sources and refuses preview and Retrieve', (_case, sources, field, code) => {
        expectRefusal(assess(pyeoOf(sources)), 'sources', ['model', 'sources', field], {code})
    })

    it('holds back a Masking of it until its Sources are configured', () => {
        const over = {id: 'masking-1', type: 'MASKING', model: {
            imageToMask: {type: 'RECIPE_REF', id: PYEO}, imageMask: {type: 'RECIPE_REF', id: PYEO}
        }}
        const missing = assess(over, pyeoOf({changeToClasses: []}))
        const refusal = {withdraw: true, wait: false, read: {refusedBy: PYEO}}
        expect(requestGateOf(readSourceRequirements(missing), IMAGE_OUTPUT)).toMatchObject(refusal)
        expect(retrieveAvailability(missing)).toMatchObject({available: false, gate: refusal})

        const repaired = pyeoOf()
        expectAllowed(assess(repaired))
        expectAllowed(assess(over, repaired))
    })
})

describe('what PyEO Alerts can read from its monitoring data', () => {
    it('requires changing the classification when no supported monitoring data can feed it', () => {
        const recipe = pyeoOf({dataSets: {LANDSAT: ['LANDSAT_9']}})
        const missing = ['VV_mean', 'VH_med']
        const options = assess(recipe, classificationOver(missing, {asset: 'users/x/radar'}))

        expectRefusal(options, 'sources', ['model', 'sources', 'classification'], {
            code: UNSUPPLIED_CLASSIFIER_INPUTS, missing
        })
    })

    it('requires changing the data sets when they can feed the classifier and clears the refusal after repair', () => {
        const needing = pyeoOf({dataSets: {LANDSAT: ['LANDSAT_9']}})
        const repaired = pyeoOf({dataSets: {SENTINEL_2: ['SENTINEL_2']}})
        const classification = classificationOver(['red', 'nir', 'redEdge1'])

        expectRefusal(assess(needing, classification), 'sources', ['model', 'sources', 'dataSets'], {
            code: UNSUPPLIED_CLASSIFIER_INPUTS, missing: ['redEdge1'], alternatives: ['SENTINEL_2']
        })
        expectAllowed(assess(repaired, classification))
    })

    it('locates monitoring and baseline gate-index refusals at the index field', () => {
        const recipe = pyeoOf({dataSets: {SENTINEL_2: ['SENTINEL_2']}}, {index: 'ebbi', threshold: 0.2})
        const finding = {code: UNAVAILABLE_GATE_INDEX, index: 'ebbi', alternatives: expect.arrayContaining(['ndvi'])}

        expectRefusal(assess(recipe), 'pyeoAlertsOptions', ['model', 'pyeoAlertsOptions', 'indexGate', 'index'],
            {...finding, source: 'MONITORING'}, {...finding, source: 'BASELINE'})
    })

    it('allows preview and Retrieve when the monitoring data supplies the optical inputs', () => {
        const recipe = pyeoOf({dataSets: {LANDSAT: ['LANDSAT_9']}})

        expectAllowed(assess(recipe, classificationOver(['red', 'nir', 'swir1', 'ndvi'])))
    })
})

const expectRefusal = (options, section, path, ...findings) => {
    const refusal = {
        code: 'CONFIGURATION_UNMET', withdraw: true, wait: false,
        read: {
            declaration: {section: {id: section}},
            item: {path},
            verdict: {status: 'UNSUPPORTED', diagnostic: {diagnostics: findings.map(finding => ({...finding, path, recipePath: [PYEO]}))}}
        }
    }
    expect(requestGateOf(readSourceRequirements(options), IMAGE_OUTPUT)).toMatchObject(refusal)
    expect(retrieveAvailability(options)).toMatchObject({available: false, gate: refusal})
}

const expectAllowed = options => {
    expect(requestGateOf(readSourceRequirements(options), IMAGE_OUTPUT)).toBeNull()
    expect(retrieveAvailability(options)).toEqual({available: true, gate: null})
}

const PYEO = 'pyeo-1'
const CLASSIFICATION = 'classification-1'
const NOW = Date.UTC(2024, 5, 1)

const assess = (recipe, ...records) => ({
    state: stateOf(recipe, ...records), recipe, recipeTypeOf, heldFor: () => null, now: NOW
})

const pyeoOf = (sources, indexGate) => ({
    id: PYEO,
    type: 'PYEO_ALERTS',
    title: 'Alerts',
    model: {
        dates: {monitoringStart: '2024-01-01', monitoringEnd: '2024-06-01'},
        sources: {classification: CLASSIFICATION, dataSets: {SENTINEL_2: ['SENTINEL_2']}, changeFromClasses: [1], changeToClasses: [2], ...sources},
        options: {corrections: ['SR']},
        pyeoAlertsOptions: {minCumulativeDetections: 2, ...(indexGate && {indexGate})}
    }
})

// A Sentinel-2 mosaic, described from its configuration: a Classification over it observes nothing.
const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {sources: {dataSets: {SENTINEL_2: ['SENTINEL_2']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}

// A Classification over the mosaic, or over an asset, trained on points it stores, its classifier reading the features
// given.
const classificationOver = (included, {asset} = {}) => ({id: CLASSIFICATION, type: 'CLASSIFICATION', model: {
    inputImagery: {images: [asset
        ? {imageId: 'i-1', type: 'ASSET', id: asset, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}
        : {imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC.id, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}
    ]},
    legend: {entries: [{value: 1}, {value: 2}]},
    classifier: {type: 'RANDOM_FOREST'},
    trainingData: {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}]}
}})

const CLASSIFICATION_RECORD = classificationOver(['red', 'nir'])

const stateOf = (recipe, ...records) => {
    const all = [recipe, ...records, ...records.some(({id}) => id === CLASSIFICATION) ? [] : [CLASSIFICATION_RECORD], MOSAIC]
    return {
        process: {
            loadedRecipes: Object.fromEntries(all.map(record => [record.id, record])),
            recipes: all.map(({id}) => ({id, revision: 1})),
            recipeListing: {checkedAt: NOW},
            saveStates: {},
            tabs: []
        }
    }
}
