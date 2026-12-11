import {NEVER, Subject} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {SUPPORTED, unsupported} from '#sepal/recipe/requirement/verdict'
import {inputImageryRequirement} from '#sepal/recipe/source/inputImagery'
import {inputImageryRequirements as plainInputs, MISSING_INPUT_IMAGERY} from '~/app/home/body/process/panels/inputImagery/inputImageryRequirements'
import {inputImageryRequirements as derivedInputs} from '~/app/home/body/process/panels/inputImageryWithDerived/inputImageryRequirements'
import {bandMathRequirements} from '~/app/home/body/process/recipe/bandMath/bandMathRequirements'
import {classificationTrainingDataRequirements, regressionTrainingDataRequirements} from '~/app/home/body/process/recipe/classification/trainingDataRequirements'
import {classificationReferenceFeedback, collectionClassifierRequirements} from '~/app/home/body/process/recipe/collections/collectionClassifierRequirements'
import {compatibleBasis, IMAGE_OUTPUT, outputLoading} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {remappingInputRequirements, remappingRequirements} from '~/app/home/body/process/recipe/remapping/remappingRequirements'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {readLocalRequirements, readOutputRequirements, readOutputRequirementsOfState, readSourceRequirements, requestGate, requestGateOf} from '~/app/home/body/process/recipe/requirements/sourceRequirements'
import {readRetrieveOutput} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'
import {OutputRegistry} from '~/app/home/body/process/sourceRuntime/outputRegistry'

// These metadata entries select the real rules exercised here. Production registration is checked separately.
const types = {
    CLASSIFICATION: {sourceRequirements: [...derivedInputs, ...classificationTrainingDataRequirements]},
    REGRESSION: {sourceRequirements: [...derivedInputs, ...regressionTrainingDataRequirements]},
    UNSUPERVISED_CLASSIFICATION: {sourceRequirements: derivedInputs},
    STACK: {sourceRequirements: plainInputs(({path}) => path[3])},
    BAND_MATH: {sourceRequirements: [...bandMathRequirements, ...plainInputs(({path}) => path[3])]},
    REMAPPING: {sourceRequirements: [...remappingInputRequirements, ...remappingRequirements]},
    TIME_SERIES: {sourceRequirements: [
        ...collectionClassifierRequirements({id: 'sources', label: 'process.timeSeries.panel.sources.button'}),
        classificationReferenceFeedback({id: 'sources', label: 'process.timeSeries.panel.sources.button'})
    ]}
}
const recipeTypeOf = type => types[type]
const runtimes = []
afterEach(() => runtimes.splice(0).forEach(runtime => runtime.close()))

describe('confirmed refusal attribution through recipe references', () => {
    it.each(['STACK', 'BAND_MATH', 'REMAPPING', 'CLASSIFICATION', 'REGRESSION', 'UNSUPERVISED_CLASSIFICATION'])(
        'locates the affected reference of %s using its declared input edge', type => {
            const recipe = {id: 'dependent', type, model: {inputImagery: {images: [
                {imageId: 'healthy-row', type: 'RECIPE_REF', id: 'healthy'},
                {imageId: 'broken-row', type: 'RECIPE_REF', id: 'broken'}
            ]}}}
            const output = refusing({code: 'INVALID_CALCULATION', recipePath: ['dependent', 'broken'], path: INPUT_IMAGES})

            const reads = readOutputRequirements({recipeTypeOf, recipe, output, recipeNames: NAMES})

            expect(at(reads, 'broken-row').item.referenceFeedback).toMatchObject({reference: {id: 'broken'}, causes: [{id: 'broken'}]})
            expect(reads.filter(read => read.item?.id === 'healthy-row')).toEqual([])
            expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({read: {outputState: true, refusedBy: 'broken'}})
        }
    )

    it('attributes a restricted classifier to the selection asking for it, without blaming its own configuration', () => {
        const recipe = {id: 'series', type: 'TIME_SERIES', model: {sources: {classification: 'classification'}}}
        const finding = {code: MULTIPLE_CLASSIFIER_INPUTS, recipePath: ['series', 'classification'], path: INPUT_IMAGES, count: 2}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: refusing(finding), recipeNames: NAMES})

        expect(at(reads, 'sources.classification').item.referenceFeedback).toMatchObject({
            reference: {id: 'classification', name: 'Classification'}, causes: [],
            unsuitable: [{finding, consumer: {id: 'series'}, recipe: {id: 'classification'}}]
        })
        expect(requestGateOf(reads, IMAGE_OUTPUT).read.refusedBy).toBeUndefined()
    })

    it.each([
        ['directly', ['dependent', 'series', 'classification']],
        ['through another recipe', ['dependent', 'over', 'series', 'classification']]
    ])('attributes a restricted upstream use %s to the recipe asking for it', (_case, recipePath) => {
        const recipe = stackOver(recipePath[1])
        const finding = {code: MULTIPLE_CLASSIFIER_INPUTS, recipePath, path: INPUT_IMAGES, count: 2}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: refusing(finding), recipeNames: NAMES})

        expect(at(reads, 'row').item.referenceFeedback).toMatchObject({
            causes: [], unsuitable: [{finding, consumer: {id: 'series'}, recipe: {id: 'classification'}}]
        })
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({read: {refusedBy: 'series'}})
    })

    it('locates a restricted use at the training data set that reuses its consumer', () => {
        const recipe = reusing('provider')
        const finding = {code: MULTIPLE_CLASSIFIER_INPUTS, recipePath: ['dependent', 'provider', 'series', 'classification'], path: INPUT_IMAGES, count: 2}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: refusing(finding), recipeNames: NAMES})
        const read = reads.find(read => read.item?.id === 'reused')

        expect(read).toMatchObject({declaration: {section: {id: 'trainingData'}}, item: {path: ['model', 'trainingData', 'dataSets', 0]}})
        expect(read.ownVerdict.diagnostic.item.referenceFeedback).toMatchObject({
            reference: {id: 'provider'}, causes: [],
            unsuitable: [{finding, consumer: {id: 'series'}, recipe: {id: 'classification'}}]
        })
    })

    it('deduplicates a restricted use while retaining a separate confirmed cause', () => {
        const recipe = stackOver('series')
        const unsuitable = {code: MULTIPLE_CLASSIFIER_INPUTS, recipePath: ['dependent', 'series', 'classification'], path: INPUT_IMAGES, count: 2}
        const output = {status: 'READY', diagnostics: [], readiness: {status: 'NOT_READY', findings: [
            unsuitable, unsuitable, {code: 'INVALID_CALCULATION', recipePath: ['dependent', 'series', 'over'], path: INPUT_IMAGES}
        ]}}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output, recipeNames: NAMES})

        expect(at(reads, 'row').item.referenceFeedback).toMatchObject({
            unsuitable: [{finding: unsuitable}], causes: [{id: 'over', name: 'Over'}]
        })
    })

    it('keeps the unsound upstream recipe as the one to repair', () => {
        const recipe = stackOver('series')
        const output = refusing({code: 'INVALID_CALCULATION', recipePath: ['dependent', 'series', 'classification'], path: INPUT_IMAGES})

        const reads = readOutputRequirements({recipeTypeOf, recipe, output, recipeNames: NAMES})

        expect(at(reads, 'row').item.referenceFeedback.causes).toEqual([{id: 'classification', name: 'Classification'}])
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({read: {refusedBy: 'classification'}})
    })

    it.each([
        ['TRAINING_DATA', 'UNDECLARED_OPERATION', reusing('mosaic'), ['dependent', 'mosaic'], 'reused', undefined],
        ['IMAGE_OUTPUT', 'NON_IMAGE_OUTPUT', stackOver('design'), ['dependent', 'design'], 'row', undefined],
        ['CLASSIFIER', 'UNDECLARED_OPERATION', stackOver('series'), ['dependent', 'series', 'mosaic'], 'row', 'series'],
        ['TRAINING_DATA', 'UNKNOWN_REASON', reusing('mosaic'), ['dependent', 'mosaic'], 'reused', undefined],
        ['CLASSIFIER', 'UNKNOWN_REASON', stackOver('series'), ['dependent', 'series', 'classification'], 'row', 'series']
    ])('keeps %s/%s a refused use rather than an intrinsic defect', (operation, code, recipe, recipePath, item, refusedBy) => {
        const finding = {operation, code, path: [], recipePath}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: refusing(finding), recipeNames: NAMES})

        expect(at(reads, item).item.referenceFeedback).toMatchObject({causes: [], unsuitable: [{finding}]})
        expect(requestGateOf(reads, IMAGE_OUTPUT).read.refusedBy).toBe(refusedBy)
    })
})

describe('requirements read against the session output', () => {
    it.each([
        ['a missing band', [image('image-1', MOSAIC, ['red', 'elevation']), image('image-2', MOSAIC, ['nir'])], {'image-1': ['MISSING_INPUT_BAND']}],
        ['an incomplete combination', [image('image-1', MOSAIC, ['red'], [ratio('nir')])], {'image-1': ['INSUFFICIENT_INPUT_BANDS']}],
        ['both', [image('image-1', MOSAIC, ['red'], [ratio('nir')]), image('image-2', MOSAIC, ['elevation'])],
            {'image-1': ['INSUFFICIENT_INPUT_BANDS'], 'image-2': ['MISSING_INPUT_BAND']}]
    ])('locates %s and holds Retrieve and previews at Input imagery', (_case, images, expected) => {
        const state = sessionWith(modelOf(images))

        const reads = readSourceRequirements(optionsOf(state))

        expect(itemCodes(reads)).toEqual(expected)
        expect(retrieveAvailability(optionsOf(state))).toMatchObject({available: false, gate: {code: 'CONFIGURATION_UNMET', section: SECTION}})
        expect(requestGate({...optionsOf(state), operation: IMAGE_OUTPUT})).toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET', section: SECTION})
        expect(readRetrieveOutput(optionsOf(state)).output.diagnostics).toEqual([{code: 'CONFIGURATION_UNMET', section: SECTION}])
    })

    it.each([false, true])('keeps a confirmed refusal beside an undescribed input (asset missing: %s)', missing => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['elevation']), image('image-2', ASSET, ['red'])]), {
            assets: missing ? {[ASSET.id]: {version: null, checkedAt: Date.now(), failure: {kind: 'DEFINITIVE', code: 'NOT_FOUND'}}} : {}
        })

        const reads = readSourceRequirements(optionsOf(state))

        expect(itemCodes(reads)).toEqual({'image-1': ['MISSING_INPUT_BAND']})
        expect(retrieveAvailability(optionsOf(state)).gate.code).toBe('CONFIGURATION_UNMET')
        expect(requestGate({...optionsOf(state), operation: IMAGE_OUTPUT}).withdraw).toBe(true)
    })

    it('starts no additional runtime work for unrelated state changes, while every consumer keeps the refusal', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['elevation']), image('image-2', ASSET, ['red'])]))
        const watch = runtimeWatching(state)
        expect(watch.operations).toHaveLength(1)
        const unrelated = unrelatedEditOf(state)

        watch.sessionIs(unrelated)
        const reads = readOutputRequirementsOfState(optionsOf(unrelated))

        expect(watch.operations).toHaveLength(1)
        expect(itemCodes(reads)).toEqual({'image-1': ['MISSING_INPUT_BAND']})
        expect(retrieveAvailability(optionsOf(unrelated)).available).toBe(false)
        expect(readRetrieveOutput(optionsOf(unrelated)).output.diagnostics).toEqual([{code: 'CONFIGURATION_UNMET', section: SECTION}])
    })

    it('reassesses the dependent recipe when an immutable source record changes', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['thermal'])]))
        expect(retrieveAvailability(optionsOf(state)).available).toBe(true)
        const changed = withRecipe(state, {...MOSAIC, model: {...MOSAIC.model, sources: {dataSets: {SENTINEL_2: ['SENTINEL_2']}, cloudPercentageThreshold: 100}}})

        const reads = readSourceRequirements(optionsOf(changed))

        expect(itemCodes(reads)).toEqual({'image-1': ['MISSING_INPUT_BAND']})
        expect(retrieveAvailability(optionsOf(changed)).available).toBe(false)
    })

    it('releases every consumer once the selected bands are repaired', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['elevation'])]))
        expect(retrieveAvailability(optionsOf(state)).available).toBe(false)
        const repaired = withRecipe(state, {...recipeOf(state), model: modelOf([image('image-1', MOSAIC, ['red'])])})

        const reads = readSourceRequirements(optionsOf(repaired))

        expect(problems(reads)).toEqual([])
        expect(retrieveAvailability(optionsOf(repaired))).toEqual({available: true, gate: null})
        expect(requestGate({...optionsOf(repaired), operation: IMAGE_OUTPUT})).toBeNull()
        expect(readRetrieveOutput(optionsOf(repaired)).output.status).toBe('READY')
    })

    it.each(['pending', 'failed'])('finds no defect from a %s observation, holding the operation with its own uncertainty', status => {
        const state = sessionWith(modelOf([image('image-1', ASSET, ['elevation'])]))
        const held = status === 'pending' ? () => null : () => ({status: 'UNAVAILABLE', diagnostics: [], error: new Error('unreadable'), assets: [ASSET.id]})

        const reads = readSourceRequirements(optionsOf(state, held))

        expect(problems(reads)).toEqual([])
        expect(retrieveAvailability(optionsOf(state, held))).toMatchObject({
            available: false, gate: {wait: status === 'pending', code: status === 'pending' ? 'SOURCE_PENDING' : 'SOURCE_UNAVAILABLE'}
        })
    })
})

describe('missing setup versus a wrong configuration', () => {
    it.each(['CLASSIFICATION', 'REGRESSION'])('attributes missing training data to %s\'s unfinished Training data', type => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['red'])], {trainingData: NO_TRAINING_DATA}), {type})

        const reads = readSourceRequirements(optionsOf(state))

        expect(problems(reads)).toEqual([expect.objectContaining({
            declaration: expect.objectContaining({section: {id: 'trainingData', label: TRAINING_DATA_SECTION}}),
            ownVerdict: expect.objectContaining({diagnostic: expect.objectContaining({incomplete: true})})
        })])
        expect(retrieveAvailability(optionsOf(state))).toMatchObject({available: false, gate: {section: TRAINING_DATA_SECTION}})
        expect(readRetrieveOutput(optionsOf(state)).output.diagnostics).toEqual([{code: 'CONFIGURATION_UNMET', section: TRAINING_DATA_SECTION}])
    })

    it('retains missing training data beside a confirmed band defect', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['elevation'])], {trainingData: NO_TRAINING_DATA}))

        const reads = readSourceRequirements(optionsOf(state))

        expect(problems(reads).map(({declaration}) => declaration.section.id)).toEqual(['inputImagery', 'trainingData'])
        expect(itemCodes(reads)).toEqual({'image-1': ['MISSING_INPUT_BAND']})
        expect(retrieveAvailability(optionsOf(state)).available).toBe(false)
    })

    it('requires no training data for a supplied decision tree', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['red'])], {
            trainingData: NO_TRAINING_DATA, classifier: {type: 'DECISION_TREE', decisionTree: '1) root 9 0 0 (0 1) *'}
        }))

        expect(problems(readSourceRequirements(optionsOf(state)))).toEqual([])
        expect(retrieveAvailability(optionsOf(state))).toEqual({available: true, gate: null})
    })

    it.each(Object.keys(emptyModels))('holds %s without input imagery and identifies the missing list', type => {
        const state = sessionWith(emptyModels[type](), {type})

        const reads = readSourceRequirements(optionsOf(state))

        expect(problems(reads)).toContainEqual(expect.objectContaining({
            item: expect.objectContaining({id: 'images'}),
            ownVerdict: expect.objectContaining({diagnostic: expect.objectContaining({incomplete: true})})
        }))
        expect(retrieveAvailability(optionsOf(state)).available).toBe(false)
        expect(readRetrieveOutput(optionsOf(state)).output.readiness.findings).toContainEqual(expect.objectContaining({code: 'MISSING_ROLE'}))
    })

    it.each(Object.keys(emptyModels))('uses the shared rule for %s\'s missing, empty and supplied input list', type => {
        const {inputImagery: _inputImagery, ...withoutList} = emptyModels[type]()
        const supplied = {...emptyModels[type](), inputImagery: {images: [image('image-1', MOSAIC, ['red'])]}}

        expect([withoutList, emptyModels[type](), supplied].map(model => inputListRead(type, model))).toEqual([
            {item: 'images', status: 'UNSUPPORTED', incomplete: true, ruleFinds: true},
            {item: 'images', status: 'UNSUPPORTED', incomplete: true, ruleFinds: true},
            {item: 'images', status: 'SUPPORTED', incomplete: false, ruleFinds: false}
        ])
    })

    it('holds an indirect consumer while leaving the diagnosis with the recipe that has no imagery', () => {
        const over = remappingOver(ID)
        const state = withRecipe(sessionWith(emptyModels.CLASSIFICATION()), over)

        const reads = readSourceRequirements({...optionsOf(state), recipe: over})

        expect(at(reads, 'r-1').item.referenceFeedback.causes).toEqual([{id: ID, name: 'Land cover'}])
        expect(requestGate({...optionsOf(state), recipe: over, operation: IMAGE_OUTPUT})).toMatchObject({withdraw: true})
    })

    it('distinguishes an asset found missing from an empty input list', () => {
        const state = sessionWith(modelOf([image('image-1', ASSET, ['elevation'])]), {
            assets: {[ASSET.id]: {version: 'v1', checkedAt: 0, failure: {kind: 'DEFINITIVE', code: 'NOT_FOUND'}}}
        })

        const result = readRetrieveOutput(optionsOf(state))

        expect(result.output.diagnostics).toContainEqual({code: 'ASSET_UNAVAILABLE', assetId: ASSET.id})
        expect(result.output.readiness?.findings || []).not.toContainEqual(expect.objectContaining({code: 'MISSING_ROLE'}))
    })
})

describe('a finding one declaration locates, beside another declaration', () => {
    it.each([
        ['holding only what the located finding holds, is not held again', 'ONLY_IMAGE', {operations: ['IMAGE_OUTPUT']}, []],
        ['holding another operation too, still holds it', 'ALSO_SEGMENTS', {operations: ['IMAGE_OUTPUT', 'PIXEL_SEGMENTS']}, ['OTHER']],
        ['naming another only through its provider, which no finding holds, is not held again', 'PROVIDER_SEGMENTS',
            {operations: ['IMAGE_OUTPUT'], providerOperations: ['PIXEL_SEGMENTS']}, []]
    ])('%s', (_case, type, holds, generic) => {
        const definition = {sourceRequirements: [LOCATING, {...OTHER, ...holds}]}
        const recipeTypeOf = () => definition
        const recipe = {id: 'located-1', type, model: {}}

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: LOCATED_FINDING})

        expect(reads.filter(({outputState}) => outputState).map(({declaration}) => declaration.id)).toEqual(generic)
        expect(requestGateOf(reads, 'IMAGE_OUTPUT')).toMatchObject({code: 'CONFIGURATION_UNMET', section: 'located'})
        expect(Boolean(requestGateOf(reads, 'PIXEL_SEGMENTS'))).toBe(generic.length > 0)
    })
})

// The output read refused for what no declaration locates is said, for a declaration finding nothing of its own, only
// where no requirement states a refusal of the same operation: a stated refusal is the reason, operation by operation.
describe('an output refusal no declaration locates, beside a requirement of the configuration', () => {
    it.each([
        ['refusing the operation, gives way to that refusal', 'STATES_IMAGE', ['IMAGE_OUTPUT'], true, ['IMAGE_OUTPUT'],
            {code: 'CONFIGURATION_UNMET', section: 'stated'}, null],
        ['refusing the operation, still holds another it alone holds', 'STATES_IMAGE_ALSO_SEGMENTS', ['IMAGE_OUTPUT'], true,
            ['IMAGE_OUTPUT', 'PIXEL_SEGMENTS'], {code: 'CONFIGURATION_UNMET', section: 'stated'}, {code: 'SOURCE_UNSUITABLE', section: 'other'}],
        ['refusing only another operation, is the reason for the one it holds', 'STATES_SEGMENTS', ['PIXEL_SEGMENTS'], true,
            ['IMAGE_OUTPUT'], {code: 'SOURCE_UNSUITABLE', section: 'other'}, {code: 'CONFIGURATION_UNMET', section: 'stated'}],
        ['met, is the reason', 'STATES_NOTHING', ['IMAGE_OUTPUT'], false, ['IMAGE_OUTPUT'],
            {code: 'SOURCE_UNSUITABLE', section: 'other'}, null]
    ])('%s', (_case, type, stated, refuses, generic, imageGate, segmentsGate) => {
        // Declared, and read, before the requirement, so that order alone would make it the reason.
        const definition = {sourceRequirements: [{...OTHER, operations: generic}, stating(stated, refuses)]}
        const recipeTypeOf = () => definition
        const recipe = {id: 'stated-1', type, model: {}}

        const reads = [...readOutputRequirements({recipeTypeOf, recipe, output: UNLOCATED_FINDING}), ...readLocalRequirements(recipe, undefined, recipeTypeOf)]

        expect(requestGateOf(reads, 'IMAGE_OUTPUT')).toMatchObject({withdraw: true, ...imageGate})
        expect(requestGateOf(reads, 'PIXEL_SEGMENTS')).toEqual(segmentsGate && expect.objectContaining({withdraw: true, ...segmentsGate}))
    })
})

describe('the requirements of a type its output read judges', () => {
    it('are not read without the source runtime\'s answers', () => {
        const state = sessionWith(modelOf([image('image-1', MOSAIC, ['red'])]))

        expect(() => requestGate({recipeTypeOf, state, recipe: recipeOf(state), operation: IMAGE_OUTPUT, now: Date.now()})).toThrow()
    })
})

const MULTIPLE_CLASSIFIER_INPUTS = 'MULTIPLE_CLASSIFIER_INPUTS'

const INPUT_IMAGES = ['model', 'inputImagery', 'images']

const NAMES = {series: 'Series', classification: 'Classification', over: 'Over', mosaic: 'Working mosaic', provider: 'Provider', design: 'Design'}

// A Classification whose one data set reuses `id`.
const reusing = id => ({id: 'dependent', type: 'CLASSIFICATION', model: {
    inputImagery: {images: []},
    trainingData: {dataSets: [{dataSetId: 'reused', type: 'RECIPE', name: NAMES[id], recipe: id}]}
}})

// A Stack whose one input is `id`.
const stackOver = id => ({id: 'dependent', type: 'STACK', model: {inputImagery: {images: [{imageId: 'row', type: 'RECIPE_REF', id}]}}})

// An output read refused for `finding` alone.
const refusing = finding => ({status: 'READY', diagnostics: [], readiness: {status: 'NOT_READY', findings: [finding]}})

const declaration = (id, codes, itemOf) => ({
    id,
    section: {id: id.toLowerCase(), label: id.toLowerCase()},
    requirement: {id, describe: () => ({message: id, details: []})},
    outputDiagnostics: {codes, itemOf}
})

const LOCATING = {
    ...declaration('LOCATED', ['LOCATED_CODE'], () => ({id: 'item-1', path: ['model', 'located'], label: 'Item'})),
    operations: ['IMAGE_OUTPUT']
}

const OTHER = declaration('OTHER', ['ELSEWHERE_CODE'], () => null)

// An output described and kept from running by what one declaration locates.
const LOCATED_FINDING = {
    status: 'READY',
    diagnostics: [],
    error: null,
    dependencyValidity: {status: 'VALID', diagnostics: []},
    readiness: {
        status: 'NOT_READY',
        findings: [{code: 'LOCATED_CODE', path: ['model', 'located'], recipePath: ['located-1']}],
        needs: {records: [], observations: []}
    }
}

// A requirement of the recipe's own configuration over `operations`, refusing it or met.
const stating = (operations, refuses) => ({
    id: 'STATED',
    section: {id: 'stated', label: 'stated'},
    requirement: {
        id: 'STATED',
        evaluate: () => refuses ? unsupported({code: 'STATED_CODE'}) : {status: SUPPORTED},
        describe: () => ({message: 'STATED', details: []})
    },
    localFacts: () => ({}),
    operations
})

// An output described and kept from running by what no declaration locates.
const UNLOCATED_FINDING = {
    ...LOCATED_FINDING,
    readiness: {...LOCATED_FINDING.readiness, findings: [{code: 'UNLOCATED_CODE', path: ['model'], recipePath: ['stated-1']}]}
}

const ID = 'classification-1'
const SECTION = 'process.classification.panel.inputImagery.button'
const TRAINING_DATA_SECTION = 'process.classification.panel.trainingData.button'

const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}
const ASSET = {id: 'users/x/covariates', type: 'ASSET'}

const image = (imageId, source, included, otherSets = []) => ({
    imageId,
    type: source.type === 'ASSET' ? 'ASSET' : 'RECIPE_REF',
    id: source.id,
    bandSetSpecs: [{id: 'image-bands', type: 'IMAGE_BANDS', included}, ...otherSets]
})

const ratio = (...included) => ({id: 'ratio', type: 'PAIR_WISE_EXPRESSION', operation: 'RATIO', included})

// Trained on points of both its classes collected on the map, unless a test says otherwise.
const modelOf = (images, model = {}) => ({
    inputImagery: {images},
    legend: {entries: [{id: 'entry-1', value: 1, label: 'Forest', color: '#000000'}, {id: 'entry-2', value: 2, label: 'Water', color: '#0000ff'}]},
    trainingData: {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 0.5, y: 0.5, class: 1}, {x: 1.5, y: 0.5, class: 2}]}]},
    classifier: {type: 'RANDOM_FOREST'},
    ...model
})

const NO_TRAINING_DATA = {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: []}]}

// Each type's configuration, its input list empty.
const emptyModels = {
    CLASSIFICATION: () => modelOf([]),
    REGRESSION: () => modelOf([], {trainingData: {dataSets: [{dataSetId: 'plots', type: 'EE_TABLE', referenceData: [{x: 0.5, y: 0.5, value: 112.4}]}]}}),
    UNSUPERVISED_CLASSIFICATION: () => ({inputImagery: {images: []}, clusterer: {type: 'KMEANS', numberOfClusters: 5}}),
    STACK: () => ({inputImagery: {images: []}, bandNames: {bandNames: []}}),
    BAND_MATH: () => ({inputImagery: {images: []}, calculations: {calculations: []}, outputBands: {outputImages: []}}),
    REMAPPING: () => ({inputImagery: {images: []}, legend: {entries: [{id: 'l-1', value: 1, label: 'Forest', color: '#000000', constraints: []}]}})
}

// Forest, where the recipe it remaps classifies 1.
const remappingOver = id => ({
    id: 'remapping-1',
    type: 'REMAPPING',
    model: {
        inputImagery: {images: [{imageId: 'r-1', type: 'RECIPE_REF', id, includedBands: [{id: 'b-class', band: 'class'}]}]},
        legend: {entries: [{id: 'l-1', value: 1, label: 'Forest', color: '#000000', booleanOperator: 'and',
            constraints: [{id: 'c-1', image: 'r-1', band: 'class', operator: '=', value: 1}]}]}
    }
})

const sessionWith = (model, {assets = {}, type = 'CLASSIFICATION'} = {}) => ({
    process: {
        loadedRecipes: {[ID]: {id: ID, type, model}, [MOSAIC.id]: MOSAIC},
        recipes: [{id: ID, name: 'Land cover'}, {id: MOSAIC.id, name: 'Covariates'}],
        recipeListing: {checkedAt: Date.now()},
        assetEvidence: {generation: 0, assets}
    }
})

const recipeOf = state => state.process.loadedRecipes[ID]

// The read of a recipe's requirement that its input list holds an image: its item, verdict, and whether it is unfinished
// rather than wrong - beside whether the shared rule finds the list lacking.
const inputListRead = (type, model) => {
    const read = readLocalRequirements({id: ID, type, model}, undefined, recipeTypeOf).find(({declaration}) => declaration.id === MISSING_INPUT_IMAGERY)
    return {
        item: read.item.id,
        status: read.verdict.status,
        incomplete: Boolean(read.verdict.diagnostic?.incomplete),
        ruleFinds: inputImageryRequirement.findings(model).length > 0
    }
}

// The session with another recipe edited, the map resized and an output settled elsewhere: nothing this recipe reads.
const unrelatedEditOf = state => ({
    ...state,
    dimensions: {width: 800, height: 600},
    process: {
        ...state.process,
        loadedRecipes: {...state.process.loadedRecipes, 'other-1': {id: 'other-1', type: 'MOSAIC', model: {}}},
        sourceOutputSettlements: (state.process.sourceOutputSettlements || 0) + 1
    }
})

const withRecipe = (state, recipe) => ({
    ...state,
    process: {...state.process, loadedRecipes: {...state.process.loadedRecipes, [recipe.id]: recipe}}
})

const optionsOf = (state, heldFor = () => null) => ({
    state, recipe: recipeOf(state), recipeId: ID, heldFor, recipeTypeOf, now: Date.now()
})

const at = (reads, item) => reads.find(read => read.item?.id === item).ownVerdict.diagnostic
const problems = reads => reads.filter(read => read.local && read.ownVerdict.status === 'UNSUPPORTED')
const itemCodes = reads => Object.fromEntries(problems(reads)
    .filter(read => read.declaration.section.id === 'inputImagery' && read.item.id !== 'images')
    .map(read => [read.item.id, read.ownVerdict.diagnostic.diagnostics.map(({code}) => code)]))

const runtimeWatching = initial => {
    let state = initial
    const changes = new Subject()
    const operations = []
    const registry = new OutputRegistry({
        session: () => ({catalogue: state.process.loadedRecipes, credentials: null, closed: false}),
        sessionChanges$: changes,
        acquisitionOf: request => outputLoading({...request, recipeTypeOf}),
        operationOf: request => {
            operations.push(request)
            return NEVER
        },
        isCompatible: compatibleBasis
    })
    runtimes.push(registry)
    registry.watchOutput$({recipeId: ID, product: {name: IMAGE_OUTPUT}, explain: true}).subscribe()
    return {
        operations,
        sessionIs: next => {
            state = next
            changes.next()
        }
    }
}
