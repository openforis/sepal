import {legacy_createStore as createStore} from 'redux'
import {NEVER} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import * as formatter from '~/translate'

// What the adapters commit over a real store, for a recipe holding two inputs of one imageId (as saved recipes of
// older versions may): the inputs and references each recipe type was left with.
stubPanelApi(() => ({recipe: {save$: () => NEVER, load$: () => NEVER, loadAll$: () => NEVER}}))
stubPanelFunctions(formatter, {msg: key => key})
const {default: bandMath} = await import('./recipe/bandMath/bandMath')
const {default: remapping} = await import('./recipe/remapping/remapping')
const {default: stack} = await import('./recipe/stack/stack')
registerPanelRecipeTypes(() => [bandMath(), remapping(), stack()])
const {appliedInputImageUpdates, removeInputImage} = await import('./inputImages')
const {submittedRecipe} = await import('./recipe/editing/formSubmission')

afterEach(disposeInstalledSessions)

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

const opened = type => {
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
    installStore(store)
    return store
}

const removed = type => {
    const store = opened(type)
    removeInputImage('r', {imageId: 'dup'})
    return store.getState().process.loadedRecipes.r
}

// As the form submits: its input first, at its own path, then the updates the adapter gives.
const applied = type => {
    const recipe = opened(type).getState().process.loadedRecipes.r
    const updates = appliedInputImageUpdates('r', DUP_C)
    return submittedRecipe(recipe, {path: ['inputImagery.images', {imageId: 'dup'}], model: DUP_C, updates})
}

const sourcesOf = model => model.inputImagery.images.map(({imageId, id}) => `${imageId}:${id}`)
const constraintsOf = model => model.legend.entries[0].constraints.map(({image, imageSource}) => [image, imageSource])
const usedBandsOf = model => model.calculations.calculations[0].usedBands.map(({imageId, imageSource}) => [imageId, imageSource])
