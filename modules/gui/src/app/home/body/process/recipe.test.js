import {legacy_createStore as createStore} from 'redux'
import {Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {initStore} from '~/store'
import {stubMessages} from '~/stubMessages.test.fixtures'

import {duplicateRecipe, loadRecipes$, saveRecipe} from './recipe'
import {stubPanelApi} from './recipeSession/panelDependencies.test.fixtures'

stubMessages(key => key)

let listings = []

stubPanelApi(() => ({recipe: {
    loadAll$: () => {
        const response = new Subject()
        listings.push(response)
        return response
    }
}}))

let store, restoreStore, subscription

beforeEach(() => {
    listings = []
})

afterEach(() => {
    subscription?.unsubscribe()
    subscription = null
    restoreStore?.()
    restoreStore = null
})

it('a duplicated recipe does not retain the source revision', () => {
    install({})

    duplicateRecipe({id: 'r1', type: 'MOSAIC', title: 'Original', revision: 7, model: {a: 1}, ui: {}})

    const copy = Object.values(processState().loadedRecipes)[0]
    expect(copy.revision).toBeUndefined()
    expect(copy.model).toEqual({a: 1})
})

describe('renaming a recipe tab', () => {
    it('gives a recipe in its setup wizard the new title', () => {
        const recipe = newRecipe()
        install({loadedRecipes: {[recipe.id]: recipe}})

        saveRecipe({id: recipe.id, title: 'toto'})

        expect(processState().loadedRecipes[recipe.id].title).toEqual('toto')
    })

    it('creates no recipe for a tab that holds none', () => {
        install({})

        saveRecipe({id: 'landing-tab', title: 'toto'})

        expect(processState().loadedRecipes).toEqual({})
    })
})

// The session's first listing is merged like any other: a recipe whose save completed while it was asked for stays.
// The merge rules themselves are in recipeSession/recipeListing.test.js; this is their wiring to the session's state.
it('the first listing keeps a recipe saved while it was in flight', () => {
    install({
        recipes: [{id: 'created', name: 'created'}], recipeListing: {epoch: 0}, saveStates: {created: {status: 'SAVING'}}
    })
    subscription = loadRecipes$().subscribe()
    store.dispatch({type: 'SAVED', reduce: state => ({
        ...state, process: {...state.process, saveStates: {created: {status: 'SAVED', revision: 1}}}
    })})

    listings.at(-1).next([{id: 'other', name: 'other'}])

    expect(processState().recipes.map(({id}) => id)).toEqual(['other', 'created'])
})

const install = values => {
    const initial = {process: {tabs: [], loadedRecipes: {}, recipes: [], saveStates: {}, ...values}}
    store = createStore((state = initial, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
}

const processState = () => store.getState().process

const newRecipe = () => ({
    id: 'r1',
    type: 'CLASSIFICATION',
    placeholder: 'Classification_2026-10-15_10-00-00',
    ui: {unsaved: true}
})
