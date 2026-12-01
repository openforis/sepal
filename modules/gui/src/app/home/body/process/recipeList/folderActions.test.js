import {defer, EMPTY as NOTHING, Subject} from 'rxjs'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {visibleLists} from './listServer.test.fixtures'

// The server, as far as these actions reach it: each request waits until the test answers it. It stores the folders
// and recipes, a removal marking them instead of erasing them, and answers with what is visible: a folder write with
// the whole folder list, a recipe move with the recipe list and a removal with both. The store holds what the test
// and the answers give it.
const world = vi.hoisted(() => ({
    server: {folders: [], recipes: []}, store: {}, pending: [], requests: [], notifications: [], closedTabs: [],
    reloads: []
}))

vi.mock('~/store', () => ({select: path => world.store[path]}))
vi.mock('~/translate', () => ({msg: key => key}))
vi.mock('~/widget/notifications', () => ({
    Notifications: {
        warning: ({message}) => world.notifications.push({level: 'warning', message}),
        error: ({message}) => world.notifications.push({level: 'error', message})
    }
}))
vi.mock('~/action-builder', () => ({
    actionBuilder: () => {
        const sets = {}
        const builder = {
            // The real store keeps a deep copy, so a value read back is never the object that was written.
            set: (path, value) => {
                sets[path] = structuredClone(value)
                return builder
            },
            // The store holds no open recipe here, so a removal has none to take out.
            del: () => builder,
            dispatch: () => Object.assign(world.store, sets)
        }
        return builder
    }
}))
vi.mock('~/widget/tabs/tabActions', () => ({closeTab: recipeId => world.closedTabs.push(recipeId)}))
vi.mock('../recipe', () => ({
    forgetRecipeSaveState: () => {},
    startListingRequest: () => ({}),
    mergeListing: (_request, recipes) => ({recipes, listingState: {}}),
    loadFolders$: () => defer(() => {
        world.reloads.push('folders')
        return NOTHING
    }),
    loadRecipes$: () => defer(() => {
        world.reloads.push('recipes')
        return NOTHING
    })
}))
vi.mock('~/apiRegistry', () => ({
    default: {folder: {
        create$: folder => request(['create', folder], () => {
            world.server.folders = [...world.server.folders, structuredClone(folder)]
            return visible().folders
        }),
        update$: (id, change) => request(['update', id, change], () => {
            world.server.folders = world.server.folders.map(stored => stored.id === id ? updated(stored, change) : stored)
            return visible().folders
        }),
        saveDefaults$: (id, defaults) => request(['defaults', id, defaults], () => visible().folders)
    }, recipe: {
        move$: (recipes, folderId) => request(['move', recipes, folderId], () => {
            const movedIds = recipes.map(({id}) => id)
            world.server.recipes = world.server.recipes.map(stored => movedIds.includes(stored.id) ? {...stored, folderId} : stored)
            return visible().recipes
        }),
        // Only a recipe still listed is taken, and everything below a folder is hidden with it.
        removeItems$: ({folders, recipes}) => request(['removeItems', {folders, recipes}], () => {
            const listedIds = visible().recipes.map(({id}) => id)
            const removedIds = recipes.map(recipe => recipe.id ?? recipe).filter(id => listedIds.includes(id))
            world.server.folders = marked(world.server.folders, folders.map(({id}) => id))
            world.server.recipes = marked(world.server.recipes, removedIds)
            return {...visible(), removedIds}
        })
    }}
}))

const {createFolder, moveItems, removeItems, renameFolder, rememberFolderDefaults} = await import('./folderActions')

describe('moving recipes and folders', () => {
    it('moves the recipes in one request', () => {
        moveItems([recipe(AT_ROOT), recipe(ALSO_AT_ROOT)], KENYA.id)

        expect(world.requests).toEqual([['move', [AT_ROOT, ALSO_AT_ROOT].map(({id}) => ({id, folderId: null})), KENYA.id]])
    })

    it('sends each moved recipe with the folder it is in, the root as null', () => {
        given({recipes: [{id: 'r1', folderId: ''}, {id: 'r2', folderId: Y2024.id}]})

        moveItems([recipe({id: 'r1', folderId: null}), recipe({id: 'r2', folderId: Y2024.id})], KENYA.id)

        expect(world.requests).toEqual([['move', [{id: 'r1', folderId: null}, {id: 'r2', folderId: Y2024.id}], KENYA.id]])
    })

    it('sends a recipe the list holds at the root from the root, whatever folder the item names', () => {
        given({recipes: [{id: 'r1', folderId: null}]})

        moveItems([recipe({id: 'r1', folderId: KENYA.id})], MOZAMBIQUE.id)

        expect(world.requests).toEqual([['move', [{id: 'r1', folderId: null}], MOZAMBIQUE.id]])
    })

    it('sends and records nothing for items already in the folder', () => {
        given({})

        moveItems([recipe(IN_2024), folder(MOSAICS)], Y2024.id)
        land()

        expect(world.requests).toEqual([])
        expect(entries()).toEqual([])
    })

    it('moves only what is not in the folder yet', () => {
        given({})

        moveItems([recipe(IN_2024), recipe(AT_ROOT)], Y2024.id)

        expect(world.requests).toEqual([['move', [{id: AT_ROOT.id, folderId: null}], Y2024.id]])
    })

    it('moves a recipe selected with the folder holding it along with that folder', () => {
        given({})

        moveItems([folder(Y2024), recipe(IN_2024)], MOZAMBIQUE.id)
        land()

        expect(world.requests).toEqual([['update', Y2024.id, {parentId: {from: KENYA.id, to: MOZAMBIQUE.id}}]])
    })

    it('moves a folder from the parent the store shows when the request is sent', () => {
        given({recipes: []})
        moveItems([recipe(AT_ROOT), folder(Y2024)], MOZAMBIQUE.id)
        world.store['process.folders'] = world.store['process.folders']
            .map(existing => existing.id === Y2024.id ? {...existing, parentId: 'elsewhere'} : existing)
        land()

        expect(world.requests.at(-1)).toEqual(['update', Y2024.id, {parentId: {from: 'elsewhere', to: MOZAMBIQUE.id}}])
    })

    it('records a move once it committed, and nothing for a refused one', () => {
        moveItems([recipe(AT_ROOT)], KENYA.id)
        expect(entries()).toEqual([])

        land()
        moveItems([recipe(ALSO_AT_ROOT)], KENYA.id)
        fail(httpError('RECIPE_PLACEMENT_CHANGED'))

        expect(entries()).toEqual([expect.objectContaining({
            kind: 'move',
            label: 'process.recipeList.history.action.move',
            recipes: [{id: AT_ROOT.id, from: null, to: KENYA.id}],
            folders: []
        })])
    })

    it('records the committed part of a partly refused mixed move', () => {
        moveItems([recipe(AT_ROOT), folder(Y2024), folder(EMPTY)], MOZAMBIQUE.id)

        land(2)
        fail(httpError('FOLDER_CHANGED'))

        expect(entries()).toEqual([expect.objectContaining({
            kind: 'move',
            recipes: [{id: AT_ROOT.id, from: null, to: MOZAMBIQUE.id}],
            folders: [{id: Y2024.id, from: KENYA.id, to: MOZAMBIQUE.id}]
        })])
    })

    // The dialog hands over the recipe with the folder the list shows it in.
    it('records a move made from the recipe tab\'s move dialog', () => {
        given({recipes: [IN_2024]})

        moveItems([{kind: 'recipe', id: IN_2024.id, folderId: IN_2024.folderId}], KENYA.id)
        land()

        expect(entries()).toEqual([expect.objectContaining({
            kind: 'move',
            recipes: [{id: IN_2024.id, from: IN_2024.folderId, to: KENYA.id}]
        })])
    })

    it('reports a move that failed', () => {
        moveItems([recipe(AT_ROOT)], KENYA.id)

        fail(httpError())

        expect(world.notifications).toEqual([{level: 'error', message: 'process.recipe.move.error'}])
    })

    it('says so when the folder moved to no longer exists', () => {
        moveItems([recipe(AT_ROOT)], KENYA.id)

        fail(httpError('FOLDER_NOT_FOUND'))

        expect(world.notifications).toEqual([{level: 'error', message: 'process.recipeList.refused.folderNotFound'}])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    // Each save answers with the whole folder list, so an answer arriving late would undo the moves before it.
    it('saves the folders one at a time', () => {
        moveItems([folder(Y2024), folder(EMPTY)], MOZAMBIQUE.id)
        expect(savedIds()).toEqual([Y2024.id])

        land(1)

        expect(savedIds()).toEqual([Y2024.id, EMPTY.id])
    })

    // Two folders of one name cannot sit side by side, and nothing tells them apart if they do.
    it('keeps a folder where it is when the destination has one of the same name, and says so', () => {
        given({folders: [...FOLDERS, {id: 'empty-home', name: 'EMPTY', parentId: null}]})

        moveItems([folder(EMPTY)], null)

        expect(world.requests).toEqual([])
        expect(world.notifications).toEqual([{level: 'warning', message: 'process.folder.move.nameTaken'}])
        expect(entries()).toEqual([])
    })

    it('still moves what went with a folder that stays', () => {
        given({folders: [...FOLDERS, {id: 'empty-home', name: 'EMPTY', parentId: null}]})

        moveItems([folder(EMPTY), folder(Y2024)], null)
        land()

        expect(savedIds()).toEqual([Y2024.id])
        expect(entries()).toEqual([expect.objectContaining({folders: [{id: Y2024.id, from: KENYA.id, to: null}]})])
    })
})

describe('removing recipes and folders', () => {
    it('removes a folder that holds folders and recipes in one request', () => {
        removeItems([folder(KENYA)])

        expect(world.requests).toEqual([['removeItems', {folders: [asSeen(KENYA)], recipes: []}]])
    })

    it('removes the recipes by id, whatever folder they are in', () => {
        removeItems([recipe(AT_ROOT), recipe(IN_2024)])

        expect(world.requests).toEqual([['removeItems', {folders: [], recipes: [AT_ROOT.id, IN_2024.id]}]])
    })

    it('sends only the top-most items of a selection', () => {
        removeItems([recipe(IN_2024), folder(KENYA), folder(Y2024), recipe(AT_ROOT), folder(MOZAMBIQUE)])

        expect(world.requests).toEqual([['removeItems', {
            folders: [asSeen(KENYA), asSeen(MOZAMBIQUE)],
            recipes: [AT_ROOT.id]
        }]])
    })

    it('sends each folder with the name and parent the store shows', () => {
        const renamed = {...KENYA, name: 'Kenia'}
        given({folders: FOLDERS.map(existing => existing.id === KENYA.id ? renamed : existing)})

        removeItems([folder(KENYA)])

        expect(world.requests).toEqual([['removeItems', {folders: [asSeen(renamed)], recipes: []}]])
    })

    it('records one entry that holds the hidden branch', () => {
        const kenya = {...KENYA, defaultAssetFolder: 'users/me/kenya', defaultWorkspaceFolder: 'kenya'}
        given({folders: FOLDERS.map(existing => existing.id === KENYA.id ? kenya : existing)})

        removeItems([folder(kenya), recipe(AT_ROOT)])
        land()

        expect(entries()).toEqual([expect.objectContaining({
            kind: 'remove',
            label: 'process.recipeList.history.action.removeMixed',
            folders: [kenya],
            recipes: [{id: AT_ROOT.id, folderId: null}],
            branch: {folders: [EMPTY, Y2024, MOSAICS], recipes: [{id: IN_2024.id, folderId: Y2024.id}]}
        })])
    })

    it('closes the tabs of every recipe below the folder', () => {
        given({recipes: [AT_ROOT, IN_2024, IN_MOSAICS]})

        removeItems([folder(KENYA)])
        land()

        expect([...world.closedTabs].sort()).toEqual([IN_2024.id, IN_MOSAICS.id])
    })

    it('records nothing when the server refuses, and reloads the lists', () => {
        removeItems([folder(KENYA)])

        fail(httpError('FOLDER_CHANGED'))

        expect(entries()).toEqual([])
        expect(world.notifications).toEqual([{level: 'error', message: 'process.recipeList.refused.folderChanged'}])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    // The removal may have applied with its answer lost, so this tab's lists may disagree with the server's.
    it.each([
        ['a folder', () => [folder(EMPTY), recipe(AT_ROOT)], 'process.folder.remove.error'],
        ['recipes only', () => [recipe(AT_ROOT)], 'process.recipe.remove.error']
    ])('reports a removal of %s that failed, loads the lists again and closes no tab', (_case, items, message) => {
        removeItems(items())

        fail(httpError())

        expect(world.notifications).toEqual([{level: 'error', message}])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
        expect(world.closedTabs).toEqual([])
        expect(entries()).toEqual([])
    })

    // Another tab removed it first, so this removal took nothing an undo could restore.
    it('records nothing for a removal that took no recipe, and still closes its tab', () => {
        given({removedElsewhere: [AT_ROOT.id]})

        removeItems([recipe(AT_ROOT)])
        land()

        expect(entries()).toEqual([])
        expect(world.closedTabs).toEqual([AT_ROOT.id])
    })
})

describe('writing the folder list', () => {
    it('renames from the name the store shows', () => {
        renameFolder(KENYA, 'Renamed')
        world.store['process.folders'] = world.store['process.folders']
            .map(existing => existing.id === KENYA.id ? {...existing, name: 'Meanwhile'} : existing)
        land()

        expect(world.requests).toEqual([['update', KENYA.id, {name: {from: 'Kenya', to: 'Renamed'}}]])
    })

    it('sends and records nothing for a rename to the name the store shows', () => {
        renameFolder(KENYA, KENYA.name)
        land()

        expect(world.requests).toEqual([])
        expect(entries()).toEqual([])
    })

    it('creates insert-only', () => {
        const created = {id: 'new', name: 'New', parentId: null}

        createFolder(created)

        expect(world.requests).toEqual([['create', created]])
    })

    it('records and reports nothing for a create whose parent a removal elsewhere hid before it landed', () => {
        createFolder({id: 'new', name: 'New', parentId: KENYA.id})
        world.server.folders = marked(world.server.folders, [KENYA.id])

        land()

        expect(entries()).toEqual([])
        expect(world.notifications).toEqual([])
    })

    it.each([
        ['FOLDER_CHANGED', 'process.recipeList.refused.folderChanged'],
        ['RECIPE_PLACEMENT_CHANGED', 'process.recipeList.refused.placementChanged'],
        ['FOLDER_NAME_TAKEN', 'process.recipeList.refused.nameTaken'],
        ['FOLDER_EXISTS', 'process.recipeList.refused.folderExists'],
        ['FOLDER_NOT_FOUND', 'process.recipeList.refused.folderNotFound']
    ])('reports a write refused with %s once and reloads folders and recipes', (code, message) => {
        renameFolder(KENYA, 'Renamed')

        fail(httpError(code))

        expect(world.notifications).toEqual([{level: 'error', message}])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    it.each([
        ['RECIPE_PLACEMENT_CHANGED', 'process.recipeList.refused.placementChanged'],
        ['FOLDER_NOT_FOUND', 'process.recipeList.refused.folderNotFound']
    ])('reports a recipe move refused with %s once and reloads, even with no recipe named', (code, message) => {
        moveItems([recipe(AT_ROOT)], KENYA.id)

        fail(httpError(code))

        expect(world.notifications).toEqual([{level: 'error', message}])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    it.each([
        'FOLDER_CHANGED', 'FOLDER_NAME_TAKEN', 'FOLDER_NOT_FOUND'
    ])('reports a folder move refused with %s once and reloads', code => {
        moveItems([folder(Y2024)], MOZAMBIQUE.id)

        fail(httpError(code))

        expect(world.notifications).toHaveLength(1)
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    it.each(['FOLDER_EXISTS', 'FOLDER_NAME_TAKEN'])('reports a create refused with %s once and reloads', code => {
        createFolder({id: 'new', name: 'New', parentId: null})

        fail(httpError(code))

        expect(world.notifications).toHaveLength(1)
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    it('remembers folder defaults without a notification when that fails', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})

        rememberFolderDefaults(KENYA.id, {defaultAssetFolder: 'a', defaultWorkspaceFolder: 'w'})
        expect(world.requests).toEqual([['defaults', KENYA.id, {defaultAssetFolder: 'a', defaultWorkspaceFolder: 'w'}]])
        fail(httpError('FOLDER_NOT_FOUND'))

        expect(world.notifications).toEqual([])
        expect(error).toHaveBeenCalled()
    })
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}
const Y2024 = {id: '2024', name: 'Kenya_2024', parentId: 'kenya'}
const MOSAICS = {id: 'mosaics', name: 'Mosaics_2024', parentId: '2024'}
const EMPTY = {id: 'empty', name: 'Empty', parentId: 'kenya'}
const FOLDERS = [KENYA, MOZAMBIQUE, Y2024, MOSAICS, EMPTY]

const AT_ROOT = {id: 'r1', folderId: null}
const ALSO_AT_ROOT = {id: 'r3', folderId: null}
const IN_2024 = {id: 'r2', folderId: '2024'}
const IN_MOSAICS = {id: 'r4', folderId: 'mosaics'}
const RECIPES = [AT_ROOT, ALSO_AT_ROOT, IN_2024]

beforeEach(() => {
    world.store = {}
    world.pending = []
    world.requests = []
    world.notifications = []
    world.closedTabs = []
    world.reloads = []
    given({})
})

// The server and this tab's store start out agreeing, apart from recipes another tab already removed.
const given = ({folders = FOLDERS, recipes = RECIPES, removedElsewhere = []}) => {
    world.server = {
        folders: structuredClone(folders),
        recipes: recipes.map(recipe => ({...recipe, removed: removedElsewhere.includes(recipe.id)}))
    }
    world.store['process.folders'] = structuredClone(folders)
    world.store['process.recipes'] = structuredClone(recipes)
}

// An item as a drag carries it: what it is, and the folder holding it.
const recipe = ({id, folderId}) => ({kind: 'recipe', id, folderId})
const folder = folder => ({kind: 'folder', id: folder.id, folderId: folder.parentId, folder})

// A folder as a removal expects to find it.
const asSeen = ({id, name, parentId}) => ({id, name, parentId})

// Sent when subscribed to, as an HTTP request is.
const request = (description, answer) => defer(() => {
    const response = new Subject()
    world.requests.push(structuredClone(description))
    world.pending.push({
        respond: () => {
            response.next(answer())
            response.complete()
        },
        fail: error => response.error(error)
    })
    return response
})

const visible = () => visibleLists(world.server)

const marked = (stored, ids) =>
    stored.map(item => ids.includes(item.id) ? {...item, removed: true} : item)

const updated = (stored, {name, parentId}) =>
    ({...stored, ...(name && {name: name.to}), ...(parentId && {parentId: parentId.to})})

// Answers the requests waiting, and those they lead to, until none is left or `count` have been answered.
const land = (count = Infinity) => {
    for (let answered = 0; answered < count && world.pending.length; answered++) {
        world.pending.shift().respond()
    }
}

const fail = error => world.pending.shift().fail(error)

const entries = () => world.store['process.listHistory']?.undo ?? []

const savedIds = () => world.requests.filter(([kind]) => kind === 'update').map(([, id]) => id)

const httpError = code => Object.assign(new Error('refused'), {response: code ? {code} : null})
