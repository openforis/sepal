import {describe, expect, it} from 'vitest'

import {classificationReferenceFeedback, classifiedOutputRequirements, collectionClassifierRequirements} from '~/app/home/body/process/recipe/collections/collectionClassifierRequirements'
import {pixelOperationsAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {readOperationReadiness} from '~/app/home/body/process/recipe/requirements/operationReadiness'

const types = Object.fromEntries(['CCDC', 'TIME_SERIES'].map(type => {
    const section = {id: 'sources', label: `process.${type === 'CCDC' ? 'ccdc' : 'timeSeries'}.panel.sources.button`}
    return [type, {sourceRequirements: [...collectionClassifierRequirements(section), classifiedOutputRequirements(section, 'breakpointBands'), classificationReferenceFeedback(section)]}]
}))
const recipeTypeOf = type => types[type]

describe.each(['CCDC', 'TIME_SERIES'])('a %s\'s pixel observations', type => {
    it('are not available where its classification\'s classifier the images cannot feed, said in Sources', () => {
        const recipe = recipeOf(type)

        const {available, gate} = assess(recipe, classificationOver(['VV_mean', 'VH_med']))

        expect(available).toBe(false)
        expect(gate).toMatchObject({withdraw: true, wait: false, code: 'CONFIGURATION_UNMET', section: sourcesSectionOf(type)})
    })

    it('are not available where its classification cannot be trained, said in Sources', () => {
        const recipe = recipeOf(type)

        const {available, gate} = assess(recipe, trainable({points: false}))

        expect(available).toBe(false)
        expect(gate).toMatchObject({withdraw: true, wait: false, code: 'CONFIGURATION_UNMET', section: sourcesSectionOf(type)})
    })

    it('are available again once the classification is one the images can feed and can be trained, nothing left to read', () => {
        const recipe = recipeOf(type)

        const {available} = assess(recipe, trainable())

        expect(available).toBe(true)
        expect(read(recipe, trainable()).acquisition).toBe(null)
    })

    it.each([
        ['a recipe the session does not hold', {type: 'RECIPE', id: 'aoi-recipe'}],
        ['the recipe itself', {type: 'RECIPE', id: ID}],
        ['an incomplete reference', {type: 'RECIPE'}]
    ])('are available over an AOI of %s, which they do not read', (_case, aoi) => {
        const recipe = recipeOf(type, {aoi})

        expect(assess(recipe, trainable()).available).toBe(true)
    })

    it('wait, finding nothing, while the session does not hold the classification, naming the operation to read it for', () => {
        const recipe = recipeOf(type)

        const {available, gate} = assess(recipe)

        expect(available).toBe(false)
        expect(gate).toMatchObject({wait: true, withdraw: false, code: 'SOURCE_PENDING'})
        expect(read(recipe).acquisition.key).toMatchObject({kind: 'READINESS', operation: 'PIXEL_OBSERVATIONS'})
    })

    it('are judged by what the runtime settles for them once it has read the classification', () => {
        const recipe = recipeOf(type)
        const settled = readiness => key => isObservationsKey(key) ? {status: 'COMPLETE', readiness, dependencyValidity: SOUND} : null

        expect(assess(recipe, undefined, settled(NOT_RUNNABLE)).gate).toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET'})
        expect(assess(recipe, undefined, settled(RUNNABLE)).available).toBe(true)
    })

    it('are unavailable, finding nothing, where the runtime could not read the classification', () => {
        const recipe = recipeOf(type)
        const failed = key => isObservationsKey(key) ? {status: 'UNAVAILABLE', error: new Error('recipe not found'), dependencyValidity: null} : null

        expect(assess(recipe, undefined, failed).gate).toMatchObject({withdraw: false, wait: false, code: 'SOURCE_UNAVAILABLE'})
    })

    it('are never answered by what the runtime holds for the recipe\'s image output', () => {
        const recipe = recipeOf(type)
        const imageOutput = ({kind}) => kind === 'DESCRIBE' ? {status: 'READY', readiness: RUNNABLE, dependencyValidity: SOUND} : null

        expect(assess(recipe, undefined, imageOutput).gate).toMatchObject({wait: true})
    })
})

// What a chart is computed from decides whether it reads again (pixelChartUpdate): an edit it depends on changes it, one
// it does not read leaves it.
describe.each(['CCDC', 'TIME_SERIES'])('what a %s\'s pixel chart is computed from', type => {
    const computationOf = (recipe, classification) => assess(recipe, classification).computation

    it.each([
        ['the bands its classifier reads', () => trainable({included: ['red', 'nir', 'ndvi']})],
        ['its classifier\'s settings', () => trainable({classifier: {type: 'RANDOM_FOREST', numberOfTrees: 50}})]
    ])('changes with %s', (_edit, edited) => {
        const recipe = recipeOf(type)

        expect(computationOf(recipe, edited())).not.toEqual(computationOf(recipe, trainable()))
    })

    it('is kept by edits it does not read: titles, layout and UI state, an AOI the observations do not read, and an unrelated recipe', () => {
        const recipe = recipeOf(type)
        const classification = trainable()
        const unrelated = {id: 'other-1', type: 'MOSAIC', model: {}}
        const edited = {
            ...recipeOf(type, {aoi: {type: 'RECIPE', id: 'another-aoi'}}),
            title: 'Renamed',
            layers: {areas: {center: {}}},
            ui: {initialized: true}
        }
        const withUnrelated = pixelOperationsAvailability({
            recipeTypeOf,
            state: {process: {loadedRecipes: {...loadedRecipesOf(edited, {...classification, title: 'Renamed classification'}), [unrelated.id]: unrelated}}},
            recipe: edited,
            heldFor: () => null,
            operations: ['PIXEL_OBSERVATIONS']
        })

        expect(withUnrelated.computation).toEqual(computationOf(recipe, classification))
    })

    it('is the same while an edit to the classification is being saved, though the chart is held', () => {
        const recipe = recipeOf(type)
        const classification = trainable()
        const saving = assess(recipe, classification, () => null, savingState())

        expect(saving.computation).toEqual(computationOf(recipe, classification))
        expect(saving.gate).toMatchObject({wait: true, withdraw: false})
        expect(assess(recipe, classification, () => null, savedState()).available).toBe(true)
    })
})

describe('a CCDC chart\'s segments', () => {
    const operations = ['PIXEL_OBSERVATIONS', 'PIXEL_SEGMENTS']
    const svm = (breakpointBands, over = {}) => ({...recipeOf('CCDC', over), model: {...recipeOf('CCDC', over).model, sources: {...recipeOf('CCDC').model.sources, breakpointBands}}})
    const unsupportedClassifier = () => trainable({classifier: {type: 'SVM', svmType: 'C_SVC'}})

    it('are refused, withdrawing the chart, where the classification no longer provides a breakpoint band, though observations need none', () => {
        const recipe = svm(['regression'])

        expect(assess(recipe, unsupportedClassifier(), () => null, undefined, ['PIXEL_OBSERVATIONS']).available).toBe(true)
        expect(assess(recipe, unsupportedClassifier(), () => null, undefined, ['PIXEL_SEGMENTS']).gate)
            .toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET'})
    })

    it('are read at the clicked pixel over an AOI the session cannot resolve, which segmenting at the pixel does not read', () => {
        const recipe = svm(['ndvi'], {aoi: {type: 'RECIPE', id: 'aoi-recipe'}})

        expect(assess(recipe, trainable(), () => null, undefined, operations).available).toBe(true)
    })
})

// The Classification a Time Series' pixel observations resolved, which the session does not hold: as the runtime read it
// for the answer it holds now, current by the runtime's own rules (outputRegistry.js) - never from an answer that
// failed, or one it no longer holds: superseded, expired or never read.
describe('the Classification a Time Series\' pixel observations resolved', () => {
    const recipe = recipeOf('TIME_SERIES')
    const stored = {id: CLASSIFICATION, type: 'CLASSIFICATION', model: {classifier: {type: 'SVM'}}}
    const answer = status => key => isObservationsKey(key)
        ? {status, readiness: RUNNABLE, dependencyValidity: SOUND, basis: [{id: ID, content: recipe}, {id: CLASSIFICATION, content: stored}]}
        : null

    it('is the record the runtime read, while it holds a current answer', () => {
        expect(readHeld(recipe, answer('COMPLETE')).recordOf(CLASSIFICATION)).toBe(stored)
    })

    it.each([
        ['the answer is unavailable', answer('UNAVAILABLE')],
        ['the runtime holds no answer', () => null]
    ])('is none where %s', (_case, heldFor) => {
        expect(readHeld(recipe, heldFor).recordOf(CLASSIFICATION)).toBe(null)
    })
})

const ID = 'recipe-1'
const CLASSIFICATION = 'classification-1'
const SOUND = {status: 'VALID', diagnostics: []}
const RUNNABLE = {status: 'READY', findings: [], needs: {records: [], observations: []}}
const NOT_RUNNABLE = {
    status: 'NOT_READY',
    findings: [{code: 'UNSUPPLIED_CLASSIFIER_INPUTS', path: ['model', 'sources', 'classification'], recipePath: [ID]}],
    needs: {records: [], observations: []}
}

const recipeOf = (type, {aoi = {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]}} = {}) => ({
    id: ID,
    type,
    title: 'Recipe',
    model: {
        aoi,
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, breakpointBands: ['ndvi'], classification: CLASSIFICATION},
        options: {corrections: ['SR']}
    }
})

// A Classification over an asset, its classifier reading the features given.
const classificationOver = included => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {inputImagery: {images: [{imageId: 'i-1', type: 'ASSET', id: 'users/x/input', bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}]}}
})

// A Landsat mosaic, described from its configuration, so a Classification over it needs no observation.
const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}

// A Classification of two classes over optical bands of that mosaic, storing points unless `points` is false.
const trainable = ({points = true, included = ['red', 'nir'], classifier = {type: 'RANDOM_FOREST'}} = {}) => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC.id, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}]},
        legend: {entries: [{value: 1}, {value: 2}]},
        trainingData: {dataSets: points ? [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}] : []},
        classifier
    }
})

const isObservationsKey = ({kind, operation}) => kind === 'READINESS' && operation === 'PIXEL_OBSERVATIONS'

const loadedRecipesOf = (recipe, classification) =>
    Object.fromEntries([recipe, classification, classification && MOSAIC].filter(Boolean).map(record => [record.id, record]))

const savedState = () => ({tabs: [{id: ID}, {id: CLASSIFICATION}], saveStates: {[CLASSIFICATION]: {status: 'SAVED', revision: 1, model: trainable().model}}})
const savingState = () => ({tabs: [{id: ID}, {id: CLASSIFICATION}], saveStates: {[CLASSIFICATION]: {status: 'SAVING', revision: 1}}})

const assess = (recipe, classification, heldFor = () => null, process = {}, operations = ['PIXEL_OBSERVATIONS']) =>
    pixelOperationsAvailability({recipeTypeOf, state: {process: {...process, loadedRecipes: loadedRecipesOf(recipe, classification)}}, recipe, heldFor, operations})

const readHeld = (recipe, heldFor) =>
    readOperationReadiness({recipe, operation: 'PIXEL_OBSERVATIONS', loadedRecipes: loadedRecipesOf(recipe), heldFor})

const read = (recipe, classification) =>
    readOperationReadiness({recipe, operation: 'PIXEL_OBSERVATIONS', loadedRecipes: loadedRecipesOf(recipe, classification)})

// Where the type says what its classifier inputs need, as its Sources toolbar button does.
const sourcesSectionOf = type => recipeTypeOf(type).sourceRequirements
    .find(({id}) => id === 'sources.classification.classifierInputs').section.label
