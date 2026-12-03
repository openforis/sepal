import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The watch against the real store, action builder and recipe session, so a new list arrives as the tab gets it and
// an opened recipe is listed as the session lists it. Storage answers each request when the test does.
const server = vi.hoisted(() => ({requests: [], closedTabs: []}))

vi.mock('~/apiRegistry', async () => {
    const {Subject} = await import('rxjs')
    const request = (kind, ...args) => {
        const response = new Subject()
        server.requests.push({kind, args, response})
        return response
    }
    return {default: {
        folder: {loadAll$: () => request('loadFolders')},
        recipe: {
            load$: recipeId => request('loadRecipe', recipeId),
            loadAll$: () => request('loadRecipes'),
            removeItems$: items => request('removeItems', items)
        }
    }}
})

vi.mock('~/eventPublisher', () => ({publishEvent: () => {}}))

vi.mock('~/widget/tabs/tabActions', () => ({closeTab: (id, statePath) => server.closedTabs.push([statePath, id])}))

const {actionBuilder} = await import('~/action-builder')
const {initStore, select, state} = await import('~/store')
const {FAILED, SAVED, SAVING} = await import('../recipeSession/saveCoordinator')
const {recipeSessionOf, startRecipeSession} = await import('../recipeSession/recipeSession')
const {hasUnsavedWork, loadFolders$, loadRecipes$, openRecipeById$} = await import('../recipe')
const {removeItems$} = await import('./listWrites')
const {recipesInLeftFolders, recipesThatLeftTheList, watchHiddenRecipeTabs} = await import('./hiddenRecipeTabs')

// The server hides a folder's whole branch, so every folder below a removed one leaves the list with it.
describe('recipesInLeftFolders', () => {
    it('closes an open recipe two levels below the removed folder', () => {
        const mosaic = openRecipe('r1', KENYA_2024_MOSAICS.id)

        const closing = recipesInLeftFolders([KENYA, KENYA_2024, KENYA_2024_MOSAICS, MOZAMBIQUE], [MOZAMBIQUE], [mosaic])

        expect(closing).toEqual([mosaic.id])
    })

    it('keeps a recipe at the root, and one whose folder is still listed', () => {
        const atRoot = openRecipe('r1', null)
        const inMozambique = openRecipe('r2', MOZAMBIQUE.id)
        const inKenya = openRecipe('r3', KENYA.id)

        const closing = recipesInLeftFolders([KENYA, MOZAMBIQUE], [MOZAMBIQUE], [atRoot, inMozambique, inKenya])

        expect(closing).toEqual([inKenya.id])
    })

    it('closes nothing on the first folder load', () => {
        const closing = recipesInLeftFolders(undefined, [MOZAMBIQUE], [openRecipe('r1', KENYA.id)])

        expect(closing).toEqual([])
    })

    it('keeps a recipe whose folder this tab never listed', () => {
        const otherUsers = openRecipe('r1', 'folder-of-another-user')
        const inKenya = openRecipe('r2', KENYA.id)

        const closing = recipesInLeftFolders([KENYA, MOZAMBIQUE], [MOZAMBIQUE], [otherUsers, inKenya])

        expect(closing).toEqual([inKenya.id])
    })
})

describe('recipesThatLeftTheList', () => {
    it('keeps an open recipe whose list entry never had a revision', () => {
        const savedHere = addedHere('r1')
        const fromListing = listed('r2')

        const closing = recipesThatLeftTheList([savedHere, fromListing], [], [savedHere.id, fromListing.id])

        expect(closing).toEqual([fromListing.id])
    })

    it('closes nothing on the first recipe load', () => {
        const closing = recipesThatLeftTheList(undefined, [listed('r2')], ['r1'])

        expect(closing).toEqual([])
    })
})

describe('watchHiddenRecipeTabs', () => {
    it('closes a draft whose folder another tab removed, and forgets its save state', () => {
        storeHolds({
            folders: [KENYA, MOZAMBIQUE],
            tabs: [tab('r1')],
            loadedRecipes: {r1: recipe('r1', KENYA.id)},
            saveStates: {r1: {status: SAVING}}
        })
        loadFolders$().subscribe()

        answer('loadFolders', [MOZAMBIQUE])

        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(select('process.loadedRecipes')).toEqual({})
        expect(hasUnsavedWork(state())).toBe(false)
    })

    it('closes a recipe not saved yet in a folder this tab removed', () => {
        storeHolds({
            folders: [KENYA, MOZAMBIQUE],
            tabs: [tab('r1')],
            loadedRecipes: {r1: {...recipe('r1', KENYA.id), ui: {unsaved: true}}}
        })
        removeItems$({folders: [KENYA], recipes: []}).subscribe()

        answer('removeItems', {folders: [MOZAMBIQUE], recipes: [], removedIds: []})

        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(select('process.loadedRecipes')).toEqual({})
        expect(hasUnsavedWork(state())).toBe(false)
    })

    // Another tab's move reaches this tab's list, and not the copy it has loaded.
    it('keeps an open recipe the list places outside the removed folder', () => {
        const loaded = recipe('r1', KENYA.id)
        storeHolds({
            folders: [KENYA, MOZAMBIQUE],
            recipes: [listed('r1', MOZAMBIQUE.id)],
            tabs: [tab('r1')],
            loadedRecipes: {r1: loaded}
        })
        loadFolders$().subscribe()

        answer('loadFolders', [MOZAMBIQUE])

        expect(server.closedTabs).toEqual([])
        expect(select('process.loadedRecipes')).toEqual({r1: loaded})
    })

    it('keeps unsaved edits when the old folder disappears before the moved recipe is listed', () => {
        const loaded = {...recipe('r1', KENYA.id), ui: {unsaved: true}}
        storeHolds({
            folders: [KENYA, MOZAMBIQUE],
            recipes: [listed('r1', KENYA.id)],
            tabs: [tab('r1')],
            loadedRecipes: {r1: loaded}
        })
        loadFolders$().subscribe()
        loadRecipes$().subscribe()

        answer('loadFolders', [MOZAMBIQUE])
        answer('loadRecipes', [listed('r1', MOZAMBIQUE.id)])

        expect(server.closedTabs).toEqual([])
        expect(select('process.loadedRecipes.r1.ui.unsaved')).toBe(true)
    })

    it('closes an edited saved recipe when the following recipe list confirms its removal', () => {
        storeHolds({
            folders: [KENYA],
            recipes: [listed('r1', KENYA.id)],
            tabs: [tab('r1')],
            loadedRecipes: {r1: {...recipe('r1', KENYA.id), ui: {unsaved: true}}}
        })
        loadFolders$().subscribe()
        loadRecipes$().subscribe()

        answer('loadFolders', [])
        expect(server.closedTabs).toEqual([])
        answer('loadRecipes', [])

        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(select('process.loadedRecipes')).toEqual({})
    })

    // Storage refuses every save of a removed recipe.
    it('closes an open recipe another tab removed, and forgets its save state', () => {
        storeHolds({
            recipes: [listed('r1')],
            tabs: [tab('r1')],
            loadedRecipes: {r1: recipe('r1')},
            saveStates: {r1: {status: FAILED}}
        })
        loadRecipes$().subscribe()

        answer('loadRecipes', [])

        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(select('process.loadedRecipes')).toEqual({})
        expect(hasUnsavedWork(state())).toBe(false)
    })

    // Opening a recipe gives it a revision in this tab's list (recipeSession.js), and storage lists only the user's own
    // recipes, so the next listing drops an administrator's recipe of another user.
    it('keeps an open recipe the list never held', () => {
        const notSavedYet = {...recipe('r2'), ui: {unsaved: true}}
        storeHolds({recipes: [listed('r1')], tabs: [tab(notSavedYet.id)], loadedRecipes: {r2: notSavedYet}})
        openRecipeById$(OTHER_USERS_RECIPE.id).subscribe()
        answer('loadRecipe', OTHER_USERS_RECIPE)
        loadRecipes$().subscribe()

        answer('loadRecipes', [listed('r1')])

        expect(server.closedTabs).toEqual([])
        expect(Object.keys(select('process.loadedRecipes'))).toEqual([notSavedYet.id, OTHER_USERS_RECIPE.id])
    })

    it('closes a recipe removed in this tab once', () => {
        storeHolds({recipes: [listed('r1')], tabs: [tab('r1')], loadedRecipes: {r1: recipe('r1')}})
        removeItems$({folders: [], recipes: ['r1']}).subscribe()

        answer('removeItems', {folders: [], recipes: [], removedIds: ['r1']})

        expect(server.closedTabs).toEqual([['process', 'r1']])
    })

    // Another tab moved r1 out of Kenya and then removed it, so this tab's removal of Kenya does not take it. Every
    // recipe opened has a save state.
    it('closes a recipe once when one answer takes both its folder and its list entry', () => {
        storeHolds({
            folders: [KENYA, MOZAMBIQUE],
            recipes: [listed('r1', MOZAMBIQUE.id)],
            tabs: [tab('r1')],
            loadedRecipes: {r1: recipe('r1', KENYA.id)},
            saveStates: {r1: {status: SAVED}}
        })
        removeItems$({folders: [KENYA], recipes: []}).subscribe()

        answer('removeItems', {folders: [MOZAMBIQUE], recipes: [], removedIds: []})

        expect(server.closedTabs).toEqual([['process', 'r1']])
    })
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const KENYA_2024 = {id: 'kenya-2024', name: '2024', parentId: KENYA.id}
const KENYA_2024_MOSAICS = {id: 'kenya-2024-mosaics', name: 'Mosaics', parentId: KENYA_2024.id}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}

const OTHER_USERS_RECIPE = {
    id: 'theirs', folderId: 'folder-of-another-user', type: 'MOSAIC', title: 'Their mosaic', revision: 3, model: {}
}

const openRecipe = (id, folderId) => ({id, folderId})

const recipe = (id, folderId = null) => ({id, folderId, type: 'MOSAIC', placeholder: `Recipe ${id}`})

// An entry as storage lists it.
const listed = (id, folderId = null) =>
    ({id, folderId, type: 'MOSAIC', name: `Recipe ${id}`, revision: 1, updateTime: '2026-11-27T09:00:00.000Z'})

// The entry saving a recipe adds before storage acknowledges its first save (recipe.jsx).
const addedHere = (id, folderId = null) => ({id, folderId, type: 'MOSAIC', name: `Recipe ${id}`})

const tab = id => ({id, type: 'MOSAIC', placeholder: `Recipe ${id}`, title: ''})

let store
let stopWatch

// The watch starts as the process section mounts, before the first folder list is loaded.
beforeEach(() => {
    server.requests = []
    server.closedTabs = []
    store = createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {process: {recipes: [], tabs: [], loadedRecipes: {}, saveStates: {}}}
    )
    initStore(store)
    startRecipeSession(store)
    stopWatch = watchHiddenRecipeTabs()
})

afterEach(() => {
    stopWatch()
    recipeSessionOf(store).dispose()
})

const storeHolds = lists =>
    Object.entries(lists)
        .reduce((builder, [list, value]) => builder.set(['process', list], value), actionBuilder('GIVEN'))
        .dispatch()

const answer = (kind, response) => {
    const {response: answered} = server.requests.filter(request => request.kind === kind).at(-1)
    answered.next(response)
    answered.complete()
}
