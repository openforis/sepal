import {describe, expect, it} from 'vitest'

import {UNSUPPORTED_CLASSIFIED_OUTPUT} from '#sepal/recipe/classifiedOutputs'
import {UNSUPPLIED_CLASSIFIER_INPUTS} from '#sepal/recipe/classifierInputs'
import {classifiedOutputRequirements, collectionClassifierRequirements} from '~/app/home/body/process/recipe/collections/collectionClassifierRequirements'
import {IMAGE_OUTPUT} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {readSourceRequirements, requestGateOf} from '~/app/home/body/process/recipe/requirements/sourceRequirements'

const types = Object.fromEntries([
    ['CCDC', 'ccdc', 'breakpointBands'],
    ['TIME_SERIES', 'timeSeries'],
    ['PHENOLOGY', 'phenology', 'band']
].map(([type, name, field]) => {
    const section = {id: 'sources', label: `process.${name}.panel.sources.button`}
    const sourceRequirements = collectionClassifierRequirements(section)
    if (field) {
        sourceRequirements.push(classifiedOutputRequirements(section, field))
    }
    return [type, {sourceRequirements}]
}))
const recipeTypeOf = type => types[type]

describe.each(['CCDC', 'TIME_SERIES', 'PHENOLOGY'])('a %s', type => {
    it.each([
        ['classification', ['VV_mean', 'VH_med'], undefined],
        ['dataSets', ['VV', 'VH'], ['SENTINEL_1']]
    ])('locates missing classifier inputs at %s and refuses preview and Retrieve', (field, included, alternatives) => {
        const recipe = recipeOf(type, {classification: CLASSIFICATION})
        const options = assess(recipe, classificationOver(included))

        expectRefusal(options, field, {code: UNSUPPLIED_CLASSIFIER_INPUTS, missing: included, ...(alternatives && {alternatives})})
    })

    // Time Series and CCDC train their selected Classification whatever they ask of it.
    it.each([
        ['deselecting the classification', undefined, () => [classificationOver(['VV_mean'])]],
        ['selecting one the images can feed', CLASSIFICATION, () => [classifiedBy({type: 'RANDOM_FOREST'}), MOSAIC]]
    ])('clears the classifier refusal after %s', (_case, classification, records) => {
        const recipe = recipeOf(type, {classification})

        expectNoRefusal(assess(recipe, ...records()))
    })
})

describe.each([
    ['CCDC', 'breakpointBands', bands => bands],
    ['PHENOLOGY', 'band', ([band]) => band]
])('a %s choosing classified outputs at its %s', (type, field, valueOf) => {
    it.each([
        ['an SVM classifying C_SVC', {type: 'SVM', svmType: 'C_SVC'}, ['regression']],
        ['an SVM of one class', {type: 'SVM', svmType: 'ONE_CLASS', oneClass: 1}, ['probability_1']]
    ])('locates unsupported bands from %s and refuses preview and Retrieve', (_case, classifier, chosen) => {
        const recipe = recipeOf(type, {classification: CLASSIFICATION, [field]: valueOf(chosen)})
        const options = assess(recipe, classifiedBy(classifier), MOSAIC)

        expectRefusal(options, field, {code: UNSUPPORTED_CLASSIFIED_OUTPUT, unsupported: chosen})
    })

    it.each([
        ['a regression a classifier able to regress provides', {type: 'RANDOM_FOREST'}, ['regression']],
        ['class probabilities an SVM classifying NU_SVC provides', {type: 'SVM', svmType: 'NU_SVC'}, ['probability_1']],
        ['a band of the images themselves', {type: 'SVM', svmType: 'ONE_CLASS', oneClass: 1}, ['ndvi']]
    ])('clears the classified output refusal for %s', (_case, classifier, chosen) => {
        const recipe = recipeOf(type, {classification: CLASSIFICATION, [field]: valueOf(chosen)})

        expectNoRefusal(assess(recipe, classifiedBy(classifier), MOSAIC))
    })

    it('waits for the classification without a confirmed finding or withdrawal', () => {
        const recipe = recipeOf(type, {classification: CLASSIFICATION, [field]: valueOf(['regression'])})
        const options = assess(recipe)

        const reads = readSourceRequirements(options)
        expect(reads.filter(({item}) => item)).toEqual([])
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject(WAITING)
        expect(retrieveAvailability(options)).toMatchObject({available: false, gate: WAITING})
    })
})

const expectRefusal = (options, field, finding) => {
    const path = ['model', 'sources', field]
    const reads = readSourceRequirements(options)
    expect(reads.filter(({item}) => item)).toMatchObject([{
        item: {path},
        verdict: {status: 'UNSUPPORTED', diagnostic: {diagnostics: [{...finding, path, recipePath: [ID]}]}}
    }])
    const refusal = {code: 'CONFIGURATION_UNMET', wait: false, withdraw: true, read: {item: {path}}}
    expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject(refusal)
    expect(retrieveAvailability(options)).toMatchObject({available: false, gate: refusal})
}

const expectNoRefusal = options => {
    const reads = readSourceRequirements(options)
    expect(reads.filter(({item}) => item)).toEqual([])
    // CCDC still needs its fitted bands described after the classifier refusal clears.
    const gate = options.recipe.type === 'CCDC' ? expect.objectContaining(WAITING) : null
    expect(requestGateOf(reads, IMAGE_OUTPUT)).toEqual(gate)
    expect(retrieveAvailability(options)).toEqual({available: !gate, gate})
}

const ID = 'recipe-1'
const CLASSIFICATION = 'classification-1'
const NOW = Date.UTC(2023, 0, 1)
const WAITING = {code: 'SOURCE_PENDING', wait: true, withdraw: false}

const assess = (recipe, ...records) => ({
    state: stateOf(recipe, ...records), recipe, recipeTypeOf, heldFor: () => null, now: NOW
})

const recipeOf = (type, sources) => ({
    id: ID,
    type,
    title: 'Recipe',
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates: {startDate: '2022-01-01', endDate: '2023-01-01', fromYear: 2022, toYear: 2022},
        sources: {dataSets: {LANDSAT: ['LANDSAT_9']}, band: 'ndvi', breakpointBands: ['ndvi'], ...sources},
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
    model: {sources: {dataSets: {LANDSAT: ['LANDSAT_9']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}

// A Classification of two classes over optical bands the Landsat scenes and its mosaic supply, by the classifier given,
// trainable: a classified band trains it, so it stores points.
const classifiedBy = classifier => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC.id, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included: ['red', 'nir']}]}]},
        legend: {entries: [{value: 1}, {value: 2}]},
        trainingData: {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}]},
        classifier
    }
})

const stateOf = (...records) => ({
    process: {
        loadedRecipes: Object.fromEntries(records.map(record => [record.id, record])),
        recipes: records.map(({id}) => ({id, revision: 1})),
        recipeListing: {checkedAt: NOW},
        saveStates: {},
        tabs: []
    }
})
