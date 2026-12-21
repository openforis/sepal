import {legacy_createStore as createStore} from 'redux'
import {beforeEach, describe, expect, it} from 'vitest'

import {appliedInputImageUpdates, removeInputImage} from '~/app/home/body/process/inputImages'
import {bandMathDerivations} from '~/app/home/body/process/recipe/bandMath/derivations'
import {bandMathInputReferences} from '~/app/home/body/process/recipe/bandMath/inputReferences'
import {submittedRecipe} from '~/app/home/body/process/recipe/editing/formSubmission'
import {remappingInputReferences} from '~/app/home/body/process/recipe/remapping/inputReferences'
import {addRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {initStore} from '~/store'

beforeEach(() => {
    const release = [
        {id: 'BAND_MATH', imageSource: true, derivedResults: bandMathDerivations, inputReferences: bandMathInputReferences},
        {id: 'REMAPPING', imageSource: true, inputReferences: remappingInputReferences},
        {id: 'STACK', imageSource: true}
    ].map(addRecipeType)
    return () => release.reverse().forEach(remove => remove())
})

describe('removing an input of a shared imageId', () => {
    it('removes every match from Band Math', () => {
        const {model} = removed('BAND_MATH')

        expect(sourcesOf(model)).toEqual(['solo:users/x/solo', 'twin:users/x/b'])
        expect(constraintsOf(model)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
        expect(usedBandsOf(model)).toEqual([['dup', undefined]])
    })

    it.each(['REMAPPING', 'STACK'])('removes the first match alone from %s', type => {
        expect(sourcesOf(removed(type).model)).toEqual(['solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
    })

    it('has Remapping read the inputs with every match removed', () => {
        expect(constraintsOf(removed('REMAPPING').model)).toEqual([['dup', undefined], ['twin', 'ASSET:users/x/b']])
    })

    it('leaves the references of another type as they were', () => {
        expect(constraintsOf(removed('STACK').model)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
    })
})

describe('applying an input of a shared imageId', () => {
    it('replaces every match in Band Math', () => {
        const {model} = applied('BAND_MATH')

        expect(sourcesOf(model)).toEqual(['dup:users/x/c', 'solo:users/x/solo', 'dup:users/x/c', 'twin:users/x/b'])
        expect(constraintsOf(model)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
        expect(usedBandsOf(model)).toEqual([['dup', undefined]])
    })

    it.each(['REMAPPING', 'STACK'])('replaces the first match alone in %s', type => {
        expect(sourcesOf(applied(type).model)).toEqual(['dup:users/x/c', 'solo:users/x/solo', 'dup:users/x/b', 'twin:users/x/b'])
    })

    it('has Remapping read the inputs with every match replaced', () => {
        expect(constraintsOf(applied('REMAPPING').model)).toEqual([['dup', undefined], ['twin', 'ASSET:users/x/b']])
    })

    it('leaves the references of another type as they were', () => {
        expect(constraintsOf(applied('STACK').model)).toEqual([['dup', 'ASSET:users/x/a'], ['twin', undefined]])
    })
})

const DUP = {imageId: 'dup', name: 'i1', type: 'ASSET', includedBands: [{id: 'red', name: 'red', band: 'red'}]}
const DUP_A = {...DUP, id: 'users/x/a'}
const DUP_B = {...DUP, id: 'users/x/b'}
const DUP_C = {...DUP, id: 'users/x/c'}
const SOLO = {...DUP, imageId: 'solo', name: 'i2', id: 'users/x/solo'}
// Shares the source of the second input of the shared imageId, so that source is unambiguous only once both are edited.
const TWIN = {...DUP, imageId: 'twin', name: 'i4', id: 'users/x/b'}

const withRecipeStore = (type, run) => {
    const model = {
        inputImagery: {images: [DUP_A, SOLO, DUP_B, TWIN]},
        calculations: {calculations: [{imageId: 'calc', name: 'c', type: 'EXPRESSION', expression: 'i1.red',
            usedBands: [{imageId: 'dup', imageName: 'i1', name: 'red', id: 'red'}], includedBands: []}]},
        outputBands: {outputImages: []},
        legend: {entries: [{id: 'e1', label: 'e', value: 1, color: '#000000', booleanOperator: 'and',
            constraints: [{id: 'c1', image: 'dup', band: 'red', operator: '>', value: 1, imageSource: 'ASSET:users/x/a'},
                {id: 'c2', image: 'twin', band: 'red', operator: '>', value: 1}]}]}
    }
    const store = createStore((state, action) => action.reduce ? action.reduce(state) : state, {
        dimensions: {width: 1, height: 1},
        process: {loadedRecipes: {r: {id: 'r', type, revision: 1, model, ui: {}}}, recipes: [], projects: [], tabs: []}
    })
    const restore = initStore(store)
    try {
        return run(store)
    } finally {
        restore()
    }
}

const removed = type => withRecipeStore(type, store => {
    removeInputImage('r', {imageId: 'dup'})
    return store.getState().process.loadedRecipes.r
})

// The submission reads the consequences of the input edit through the real store adapter.
const applied = type => withRecipeStore(type, store => {
    const recipe = store.getState().process.loadedRecipes.r
    const updates = appliedInputImageUpdates('r', DUP_C)
    return submittedRecipe(recipe, {path: ['inputImagery.images', {imageId: 'dup'}], model: DUP_C, updates})
})

const sourcesOf = model => model.inputImagery.images.map(({imageId, id}) => `${imageId}:${id}`)
const constraintsOf = model => model.legend.entries[0].constraints.map(({image, imageSource}) => [image, imageSource])
const usedBandsOf = model => model.calculations.calculations[0].usedBands.map(({imageId, imageSource}) => [imageId, imageSource])
