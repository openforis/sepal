import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {watchListedRecipeFolders} from '~/app/home/body/process/recipeList/listedRecipeFolders'
import {initStore, select} from '~/store'

describe('watchListedRecipeFolders', () => {
    it('moves an open recipe to the folder a new list places it in', () => {
        givenOpen({id: 'r1', folderId: 'kenya'})

        listArrives([{id: 'r1', folderId: 'tanzania'}])

        expect(loadedFolderId('r1')).toBe('tanzania')
    })

    it('moves an open recipe to the root when a new list places it there', () => {
        givenOpen({id: 'r1', folderId: 'kenya'})

        listArrives([{id: 'r1', folderId: null}])

        expect(loadedFolderId('r1')).toBeNull()
    })

    it('leaves an open recipe the list does not hold where it is', () => {
        givenOpen({id: 'unsaved', folderId: 'kenya'})

        listArrives([{id: 'r1', folderId: 'tanzania'}])

        expect(loadedFolderId('unsaved')).toBe('kenya')
    })
})

let stopWatch, restoreStore

const givenOpen = recipe =>
    actionBuilder('OPEN').set(['process.loadedRecipes', recipe.id], recipe).dispatch()

const listArrives = recipes =>
    actionBuilder('LIST').set('process.recipes', recipes).dispatch()

const loadedFolderId = id => select(['process.loadedRecipes', id, 'folderId'])

beforeEach(() => {
    restoreStore = initStore(createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {process: {recipes: [], loadedRecipes: {}}}
    ))
    stopWatch = watchListedRecipeFolders()
})

afterEach(() => {
    stopWatch()
    restoreStore()
})
