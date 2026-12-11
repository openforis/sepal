import {describe, expect, it} from 'vitest'

import {readImageOutput} from '#sepal/recipe/output/readImageOutput'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {IMAGE_OUTPUT} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {remappingInputRequirements, remappingRequirements} from '~/app/home/body/process/recipe/remapping/remappingRequirements'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {readOutputRequirements, requestGate, requestGateOf} from '~/app/home/body/process/recipe/requirements/sourceRequirements'

const definition = {sourceRequirements: [...remappingInputRequirements, ...remappingRequirements]}
const recipeTypeOf = () => definition

describe('legend constraints', () => {
    it('locates every missing input or omitted band at the legend entry reading it', () => {
        const recipe = remappingOf([
            entry('valid', [constraint('i-1', 'class')]),
            entry('removed', [constraint('i-gone', 'class'), constraint('i-gone', 'ndvi')]),
            entry('notIncluded', [constraint('i-1', 'ndvi'), constraint('i-1', 'class')])
        ])
        const output = describedFor(recipe)()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output})

        expect(reads.filter(read => read.item).map(({item, ownVerdict}) => [item.id, ownVerdict.diagnostic.diagnostics.map(({code}) => code)]))
            .toEqual([
                ['removed', ['MISSING_CONSTRAINT_INPUT', 'MISSING_CONSTRAINT_INPUT']],
                ['notIncluded', ['CONSTRAINT_BAND_NOT_INCLUDED']]
            ])
    })

    it('retains the constraint positions of distinct findings on the same entry', () => {
        const recipe = remappingOf([entry('l-1', [constraint('i-1', 'ndvi'), constraint('i-gone', 'class')])])

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: describedFor(recipe)()})

        expect(Object.fromEntries(reads.find(read => read.item?.id === 'l-1').ownVerdict.diagnostic.diagnostics.map(({code, path}) => [path.at(-1), code])))
            .toEqual({0: 'CONSTRAINT_BAND_NOT_INCLUDED', 1: 'MISSING_CONSTRAINT_INPUT'})
    })

    it.each([
        ['an input since removed', 'i-gone', 'class'],
        ['a band its input does not include', 'i-1', 'ndvi']
    ])('holds image output at Mapping while a constraint reads %s', (_case, image, band) => {
        const recipe = remappingOf([entry('l-1', [constraint(image, band)])])

        expect(requestGate({recipeTypeOf, state: stateOf(recipe), recipe, operation: IMAGE_OUTPUT, heldFor: describedFor(recipe)}))
            .toMatchObject({code: 'CONFIGURATION_UNMET', section: MAPPING, withdraw: true})
    })

    it('releases the gate once each constraint reads an included band', () => {
        const recipe = remappingOf([entry('l-1', [constraint('i-1', 'class')])])

        expect(requestGate({recipeTypeOf, state: stateOf(recipe), recipe, operation: IMAGE_OUTPUT, heldFor: describedFor(recipe)})).toBeNull()
    })
})

describe('an indirect Remapping consumer', () => {
    it.each([
        ['an input since removed', 'i-gone', 'class'],
        ['a band its input does not include', 'i-1', 'ndvi']
    ])('holds its reference and keeps the diagnosis upstream when it reads %s', (_case, image, band) => {
        const remapped = remappingOf([entry('l-1', [constraint(image, band)])])
        const over = remappingOver(remapped)
        const state = stateOf(over, remapped)
        const heldFor = describedFor(over, remapped)

        const reads = readOutputRequirements({recipeTypeOf, recipe: over, output: heldFor()})

        expect(feedbackAt(reads, 'r-1').causes).toEqual([{id: remapped.id, name: remapped.id}])
        expect(retrieveAvailability({recipeTypeOf, state, recipe: over, heldFor})).toMatchObject({available: false, gate: {read: {refusedBy: remapped.id}}})
        expect(requestGate({recipeTypeOf, state, recipe: over, operation: IMAGE_OUTPUT, heldFor})).toMatchObject({withdraw: true})
    })

    it('is available once the upstream constraint is repaired', () => {
        const remapped = remappingOf([entry('l-1', [constraint('i-1', 'class')])])
        const over = remappingOver(remapped)
        const state = stateOf(over, remapped)
        const heldFor = describedFor(over, remapped)

        expect(retrieveAvailability({recipeTypeOf, state, recipe: over, heldFor}).available).toBe(true)
        expect(requestGate({recipeTypeOf, state, recipe: over, operation: IMAGE_OUTPUT, heldFor})).toBeNull()
    })
})

describe('confirmed reference feedback', () => {
    it.each(['NEEDS_EVIDENCE', 'UNAVAILABLE'])('does not invent a finding from %s', status => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output(status)})

        expect(reads.filter(read => read.item)).toEqual([])
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({code: status === 'NEEDS_EVIDENCE' ? 'SOURCE_PENDING' : 'SOURCE_UNAVAILABLE'})
    })

    it('locates each confirmed origin at its direct reference without changing the execution gate', () => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [finding('a', 'math'), finding('healthy')]), recipeNames: NAMES})

        expect(feedbackAt(reads, 'r-1')).toMatchObject({reference: {id: 'a', name: 'Remapping A'}, origins: [{id: 'math', name: 'Band Math'}]})
        expect(feedbackAt(reads, 'healthy')).toMatchObject({reference: {id: 'healthy', name: 'Other recipe'}, origins: [{id: 'healthy', name: 'Other recipe'}]})
        expect(reads.filter(read => read.item).map(read => read.item.id)).toEqual(['healthy', 'r-1'])
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({code: 'SOURCE_UNSUITABLE', read: {outputState: true, refusedBy: 'math'}, withdraw: true})
        expect(readOutputRequirements({recipeTypeOf, recipe, output: output('READY')}).filter(read => read.item)).toEqual([])
    })

    it('omits intermediate recipes and deduplicates repeated findings from an origin', () => {
        const route = {...finding('a'), recipePath: ['remapping-2', 'a', 'intermediate', 'math']}
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [route, {...route, code: 'MISSING_INPUT_BAND'}]), recipeNames: NAMES})

        expect(feedbackAt(reads, 'r-1').origins).toEqual([{id: 'math', name: 'Band Math'}])
    })

    it.each([
        [['a', 'a'], ['a']],
        [['math', 'math'], ['math']],
        [['math', 'second', 'math'], ['math', 'second']],
        [['a', 'math', 'a', 'math'], ['a', 'math']]
    ])('keeps each reported origin once for %j', (origins, expected) => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', origins.map(origin => finding('a', origin))), recipeNames: NAMES})

        expect(feedbackAt(reads, 'r-1').origins.map(({id}) => id)).toEqual(expected)
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
    })

    it('retains both an intrinsic problem and other confirmed origins', () => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [finding('a', 'math'), finding('a'), finding('a', 'second')]), recipeNames: NAMES})

        expect(feedbackAt(reads, 'r-1').origins).toEqual([
            {id: 'math', name: 'Band Math'}, {id: 'a', name: 'Remapping A'}, {id: 'second', name: 'Second origin'}
        ])
    })

    it('retains its reference when a reported route establishes no origin', () => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [{...finding('a'), recipePath: ['remapping-2', 'a', null]}]), recipeNames: NAMES})

        expect(feedbackAt(reads, 'r-1')).toMatchObject({reference: {id: 'a', name: 'Remapping A'}, origins: []})
    })

    it('keeps distinct identities whose display names happen to be equal', () => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [finding('a', 'math'), finding('a', 'second')]),
            recipeNames: {a: 'Same name', math: 'Same name', second: 'Same name'}})

        expect(feedbackAt(reads, 'r-1').origins).toEqual([{id: 'math', name: 'Same name'}, {id: 'second', name: 'Same name'}])
    })

    it.each([{recipePath: ['remapping-2']}, {recipePath: ['another-root', 'a']}])('does not guess a reference for $recipePath', ({recipePath}) => {
        const recipe = over()

        const reads = readOutputRequirements({recipeTypeOf, recipe, output: output('NOT_READY', [{...finding('a'), recipePath}])})

        expect(reads.filter(read => read.item)).toEqual([])
    })
})

const NAMES = {a: 'Remapping A', healthy: 'Other recipe', math: 'Band Math', second: 'Second origin'}
const feedbackAt = (reads, id) => reads.find(read => read.item?.id === id).ownVerdict.diagnostic.item.referenceFeedback
const finding = (via, origin = via) => ({code: 'INVALID_CALCULATION', recipePath: ['remapping-2', ...new Set([via, origin])], path: ['model', 'calculations', 'calculations', 0]})
const output = (status, findings = []) => ({status: 'READY', readiness: {status, findings}, diagnostics: []})
const over = () => {
    const recipe = remappingOver({id: 'a'})
    recipe.model.inputImagery.images.unshift({imageId: 'healthy', type: 'RECIPE_REF', id: 'healthy', includedBands: []})
    recipe.model.inputImagery.images.push({imageId: 'asset-a', type: 'ASSET', id: 'a', includedBands: []})
    return recipe
}

const MAPPING = 'process.remapping.panel.mapping.button.label'
const ASSET = 'users/x/a'

const constraint = (image, band) => ({id: `${image}-${band}`, image, band, operator: '>', value: 1})

const entry = (id, constraints) => ({id, label: id, value: 1, color: '#000000', booleanOperator: 'and', constraints})

// One asset input including `class`, which the asset stores beside `ndvi`.
const remappingOf = entries => ({
    id: 'remapping-1',
    type: 'REMAPPING',
    title: 'Remapped',
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'ASSET', id: ASSET, includedBands: [{id: 'b-class', band: 'class'}]}]},
        legend: {entries}
    }
})

// Where the Remapping it remaps assigns class 1.
const remappingOver = remapped => ({
    id: 'remapping-2',
    type: 'REMAPPING',
    model: {
        inputImagery: {images: [{imageId: 'r-1', type: 'RECIPE_REF', id: remapped.id, includedBands: [{id: 'b-class', band: 'class'}]}]},
        legend: {entries: [entry('l-1', [constraint('r-1', 'class')])]}
    }
})

const stateOf = (...recipes) => ({
    process: {
        loadedRecipes: Object.fromEntries(recipes.map(recipe => [recipe.id, recipe])),
        recipes: recipes.map(({id}) => ({id, revision: 1})),
        recipeListing: {checkedAt: Date.now()},
        saveStates: {},
        tabs: []
    }
})

// What the runtime holds once the recipe was described over these records: its input asset observed.
const describedFor = (recipe, ...records) => {
    const loadedRecipes = Object.fromEntries([recipe, ...records].map(record => [record.id, record]))
    const graph = buildMapDependencyGraph({recipe, loadedRecipes})
    const {description, diagnostics, readiness} = readImageOutput({
        graph,
        declarationFor: ({type}) => recipeType(type)?.imageOutput,
        readinessFor: ({type}) => recipeType(type),
        observationFor: ({type, id}) => type === 'ASSET' && id === ASSET
            ? {bands: ['class', 'ndvi'].map(name => ({name, dataType: {arrayDimensions: 0}})), evidence: []}
            : undefined
    })
    const terminal = {status: 'READY', description, diagnostics, error: null, dependencyValidity: {status: 'VALID', diagnostics: []}, readiness}
    return () => terminal
}
