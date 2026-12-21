import {legacy_createStore as createStore} from 'redux'
import {firstValueFrom, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {recipePersistence} from '~/app/home/body/process/recipeSession/recipePersistence'
import {currentStore} from '~/store'

import {disposeInstalledSessions, installStore, openStoredRecipe} from './recipeSession.test.fixtures'
import {checkSaves, recipeStorage} from './recipeStorage.test.fixtures'

// A test ending through the session fixtures (recipeSession.test.fixtures.js) fails for any save storage refused or could
// not process, once every session it installed is disposed - so nothing a disposed session was still doing reaches
// storage after. Over the real store, session and storage fake; compression answers when a case says so.

let storage, compressions
const encode$ = recipe => {
    const compressed = new Subject()
    compressions.push({recipe, compressed})
    return compressed
}

const ID = 'recipe-1'
const RECORD = {id: ID, type: 'BAND_MATH', revision: 1, model: {bands: ['VV', 'VH']}}
const OTHER = {...RECORD, id: 'recipe-2'}

beforeEach(() => {
    storage = recipeStorage({records: [RECORD, OTHER]})
    compressions = []
})

afterEach(disposeInstalledSessions)

describe('a test ending', () => {
    it('fails for a save storage refused, naming the recipe, the revision it expected and what storage answered', async () => {
        const store = editing()
        storage.store({...RECORD, revision: 2})
        edit(store, ['VV'])
        await compress(0)

        expect(disposeInstalledSessions).toThrow('recipe-1, expecting revision 1: 412 RECIPE_REVISION_CONFLICT (stored at revision 2)')
    })

    it('fails for a save storage could not process', async () => {
        await firstValueFrom(storage.save$({id: ID, type: RECORD.type, gzippedContents: new Uint8Array([1, 2, 3]), expectedRevision: 1}))
            .catch(() => {})

        expect(checkSaves).toThrow('recipe-1, expecting revision 1: 500')
    })

    it('fails again for a storage that refuses again, once its earlier refusal was reported', async () => {
        await refusedSave()
        expect(checkSaves).toThrow('recipe-1, expecting revision 7: 412')
        expect(checkSaves).not.toThrow()

        await refusedSave()

        expect(checkSaves).toThrow('recipe-1, expecting revision 7: 412')
    })

    it('disposes every session and restores the original store before reporting a failed save', async () => {
        const previous = currentStore()
        const store = editing()
        const other = editing(OTHER)
        storage.store({...RECORD, revision: 2})
        edit(store, ['VV'])
        await compress(0)
        edit(other, ['VH'], OTHER.id)
        const sent = storage.saves.length

        expect(disposeInstalledSessions).toThrow('412')
        expect(currentStore()).toBe(previous)
        await compress(1)

        expect(storage.saves).toHaveLength(sent)
    })

    it('passes once storage accepted what it received, whatever was still being compressed', async () => {
        const store = editing()
        edit(store, ['VV'])
        await compress(0)
        edit(store, ['VH'])

        expect(disposeInstalledSessions).not.toThrow()
        expect(storage.stored(ID).model.bands).toEqual(['VV'])
    })
})

// A store installed with the record opened as navigation opens it.
const editing = ({id, revision} = RECORD) => {
    const store = installStore(createStore((state, action) => action.reduce ? action.reduce(state) : state, {
        process: {loadedRecipes: {}, recipes: [{id, revision}], tabs: [], saveStates: {}}
    }), recipePersistence(storage, encode$), () => {})
    openStoredRecipe(store, storage, id)
    return store
}

const edit = (store, bands, id = ID) =>
    store.dispatch(actionBuilder('EDIT_BANDS').set(['process.loadedRecipes', id, 'model', 'bands'], bands).build())

const refusedSave = () =>
    firstValueFrom(storage.save$({id: ID, type: RECORD.type, gzippedContents: RECORD, expectedRevision: 7})).catch(() => {})

// The save compressed, and what storage answers taken up once the promise it is awaited through settles.
const compress = async index => {
    const {recipe, compressed} = compressions[index]
    compressed.next(recipe)
    compressed.complete()
    await new Promise(resolve => setTimeout(resolve, 0))
}
