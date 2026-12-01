import {legacy_createStore as createStore} from 'redux'
import {beforeEach, describe, expect, it, vi} from 'vitest'

// The writes against the real store and action builder, so a store change is seen as the tab sees it. Storage
// answers each request when the test does.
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
            loadAll$: () => request('loadRecipes'),
            move$: (recipes, folderId) => request('move', recipes, folderId),
            removeItems$: items => request('removeItems', items),
            restoreItems$: items => request('restoreItems', items)
        }
    }}
})

vi.mock('~/widget/tabs/tabActions', () => ({closeTab: (id, statePath) => server.closedTabs.push([statePath, id])}))

// The installed session forgets a save state by taking it out of the store, as recipeSession.js does.
vi.mock('../recipeSession/recipeSession', async () => {
    const {actionBuilder} = await import('~/action-builder')
    return {currentRecipeSession: () => ({
        forget: recipeId => actionBuilder('FORGET_SAVE_STATE').del(['process.saveStates', recipeId]).dispatch()
    })}
})

const {actionBuilder} = await import('~/action-builder')
const {currentStore, initStore, select, state} = await import('~/store')
const {SAVING} = await import('../recipeSession/saveCoordinator')
const {hasUnsavedWork, loadFolders$, loadRecipes$} = await import('../recipe')
const {moveRecipes$, removeItems$, restoreItems$} = await import('./listWrites')

// A move answers with the listing, merged like any other, where a recipe still saving keeps its own entry.
describe('moving a recipe', () => {
    it('lists it in the folder it moved to while a save of it is outstanding', () => {
        storeHolds({recipes: [recipe('r1', 'from')], saveStates: {r1: {status: SAVING}}})
        moveRecipes$([{id: 'r1', folderId: 'from'}], 'to').subscribe()

        answer('move', [recipe('r1', 'to')])

        expect(select('process.recipes').map(({folderId}) => folderId)).toEqual(['to'])
    })

    it('moves it in a tab opened while the move was in flight', () => {
        storeHolds({recipes: [recipe('r1', 'from')]})
        moveRecipes$([{id: 'r1', folderId: 'from'}], 'to').subscribe()
        storeHolds({loadedRecipes: {r1: recipe('r1', 'from')}})

        answer('move', [recipe('r1', 'to')])

        expect(select('process.loadedRecipes.r1.folderId')).toBe('to')
    })
})

// The server hides everything below a removed folder, and this tab lets the branch go as it lets a removed
// recipe go.
describe('removing folders and recipes', () => {
    it('removing items sets both lists in one change', () => {
        storeHolds({folders: [KENYA, KENYA_2024, MOZAMBIQUE], recipes: [recipe('r1', KENYA_2024.id), recipe('r2')]})
        const changes = listChanges()
        removeItems$({folders: [KENYA], recipes: []}).subscribe()

        answer('removeItems', {folders: [MOZAMBIQUE], recipes: [recipe('r2')], removedIds: []})

        expect(changes).toEqual([{folders: [MOZAMBIQUE], recipes: [recipe('r2')]}])
    })

    it('a recipe below a removed folder leaves the list, its tab and its save state', () => {
        storeHolds({
            folders: [KENYA, KENYA_2024],
            recipes: [recipe('r1', KENYA_2024.id)],
            loadedRecipes: {r1: recipe('r1', KENYA_2024.id)},
            saveStates: {r1: {status: SAVING}}
        })
        removeItems$({folders: [KENYA], recipes: []}).subscribe()

        answer('removeItems', {folders: [], recipes: [], removedIds: []})

        expect(select('process.recipes')).toEqual([])
        expect(select('process.loadedRecipes')).toEqual({})
        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(hasUnsavedWork(state())).toBe(false)
    })

    it('keeps a branch recipe the answer still lists, with its tab and its save state', () => {
        storeHolds({
            folders: [KENYA],
            recipes: [recipe('r1', KENYA.id)],
            loadedRecipes: {r1: recipe('r1', KENYA.id)},
            saveStates: {r1: {status: SAVING}}
        })
        removeItems$({folders: [KENYA], recipes: []}).subscribe()

        // Another tab moved it to the root before the removal committed.
        answer('removeItems', {folders: [], recipes: [recipe('r1')], removedIds: []})

        expect(select('process.recipes').map(({id}) => id)).toEqual(['r1'])
        expect(select('process.loadedRecipes')).toEqual({r1: recipe('r1', KENYA.id)})
        expect(server.closedTabs).toEqual([])
        expect(select('process.saveStates.r1.status')).toBe(SAVING)
    })

    it('a refused removal leaves the lists, the tabs and the save states as they were', () => {
        const before = {
            folders: [KENYA],
            recipes: [recipe('r1', KENYA.id)],
            loadedRecipes: {r1: recipe('r1', KENYA.id)},
            saveStates: {r1: {status: SAVING}}
        }
        storeHolds(before)
        const errors = []
        removeItems$({folders: [KENYA], recipes: []}).subscribe({error: error => errors.push(error)})

        const refusal = new Error('FOLDER_CHANGED')
        refuse('removeItems', refusal)

        expect(errors).toEqual([refusal])
        expect(select('process')).toEqual(expect.objectContaining(before))
        expect(server.closedTabs).toEqual([])
    })

    it.each([
        ['by id', 'r1'],
        ['as placed', {id: 'r1', folderId: null}]
    ])('a recipe removed %s leaves the list, its tab and its save state', (_form, removed) => {
        storeHolds({recipes: [recipe('r1')], saveStates: {r1: {status: SAVING}}})
        removeItems$({folders: [], recipes: [removed]}).subscribe()

        answer('removeItems', {folders: [], recipes: [], removedIds: ['r1']})

        expect(select('process.recipes')).toEqual([])
        expect(server.closedTabs).toEqual([['process', 'r1']])
        expect(hasUnsavedWork(state())).toBe(false)
    })

    it('the removal answers the branch it took', () => {
        storeHolds({
            folders: [KENYA, KENYA_2024],
            recipes: [recipe('r1', KENYA.id), recipe('r2', KENYA_2024.id), recipe('r3')]
        })
        const removals = []
        removeItems$({folders: [KENYA], recipes: ['r3']}).subscribe(removal => removals.push(removal))
        storeHolds({folders: [KENYA, KENYA_2024, KENYA_2025]})

        answer('removeItems', {folders: [], recipes: [], removedIds: ['r3']})

        expect(removals).toEqual([{
            removedIds: ['r3'],
            branch: {
                folders: [KENYA_2024],
                recipes: [{id: 'r1', folderId: KENYA.id}, {id: 'r2', folderId: KENYA_2024.id}]
            }
        }])
    })

    it('a listing already in flight does not bring the branch back', () => {
        storeHolds({folders: [KENYA], recipes: [recipe('r1', KENYA.id)]})
        removeItems$({folders: [KENYA], recipes: []}).subscribe()
        loadRecipes$().subscribe()

        answer('removeItems', {folders: [], recipes: [], removedIds: []})
        answer('loadRecipes', [recipe('r1', KENYA.id)])

        expect(select('process.recipes')).toEqual([])
    })
})

describe('restoring folders and recipes', () => {
    it('restoring items sets both lists in one change', () => {
        storeHolds({folders: [MOZAMBIQUE], recipes: [recipe('r2')]})
        const changes = listChanges()
        restoreItems$({folderIds: [KENYA.id], recipeIds: ['r3']}).subscribe()

        answer('restoreItems', {folders: [KENYA, MOZAMBIQUE], recipes: [recipe('r1', KENYA.id), recipe('r2'), recipe('r3')]})

        expect(sent('restoreItems')).toEqual([[{folders: [KENYA.id], recipes: ['r3']}]])
        expect(changes).toEqual([{
            folders: [KENYA, MOZAMBIQUE],
            recipes: [recipe('r1', KENYA.id), recipe('r2'), recipe('r3')]
        }])
    })

    it('a listing already in flight does not take back what came back with a folder', () => {
        restoreItems$({folderIds: [KENYA.id], recipeIds: ['r2']}).subscribe()
        loadRecipes$().subscribe()

        answer('restoreItems', {folders: [KENYA], recipes: [recipe('r1', KENYA.id), recipe('r2')]})
        answer('loadRecipes', [])

        expect(select('process.recipes').map(({id}) => id)).toEqual(['r1', 'r2'])
    })
})

// Both answer the folder list as well, which a folder listing asked for before the answer could undo.
it.each([
    ['removal', () => removeItems$({folders: [KENYA], recipes: []}), 'removeItems', {folders: [], recipes: [], removedIds: []}],
    ['restore', () => restoreItems$({folderIds: [KENYA.id], recipeIds: []}), 'restoreItems', {folders: [], recipes: []}]
])('a folder listing asked for during a %s of list items waits for its answer', (_write, write$, kind, response) => {
    write$().subscribe()
    loadFolders$().subscribe()
    expect(sent('loadFolders')).toHaveLength(0)

    answer(kind, response)

    expect(sent('loadFolders')).toHaveLength(1)
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const KENYA_2024 = {id: 'kenya-2024', name: '2024', parentId: KENYA.id}
const KENYA_2025 = {id: 'kenya-2025', name: '2025', parentId: KENYA.id}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}

const recipe = (id, folderId = null) => ({id, folderId, name: `Recipe ${id}`})

beforeEach(() => {
    server.requests = []
    server.closedTabs = []
    initStore(createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {process: {folders: [], recipes: [], loadedRecipes: {}, saveStates: {}}}
    ))
})

const storeHolds = lists =>
    Object.entries(lists)
        .reduce((builder, [list, value]) => builder.set(['process', list], value), actionBuilder('GIVEN'))
        .dispatch()

// Each store change that gave the tab a new folder or recipe list, with both lists as they then were.
const listChanges = () => {
    const changes = []
    let previous = lists()
    currentStore().subscribe(() => {
        const current = lists()
        if (current.folders !== previous.folders || current.recipes !== previous.recipes) {
            changes.push(current)
        }
        previous = current
    })
    return changes
}

const lists = () => ({folders: select('process.folders'), recipes: select('process.recipes')})

const answer = (kind, response) => {
    const {response: answered} = lastRequest(kind)
    answered.next(response)
    answered.complete()
}

const refuse = (kind, error) =>
    lastRequest(kind).response.error(error)

const lastRequest = kind => server.requests.filter(request => request.kind === kind).at(-1)

const sent = kind => server.requests.filter(request => request.kind === kind).map(({args}) => args)
