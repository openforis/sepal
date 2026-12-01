import {defer, EMPTY, of, throwError} from 'rxjs'
import {beforeEach, describe, expect, it, vi} from 'vitest'

import {isVisibleFolder, visibleLists} from './listServer.test.fixtures'

// The server keeps the folders, trimming names as the real one does, and the recipes. A removal marks them instead
// of erasing them and a restore clears the marks, and every answer lists only what is visible, so whatever is below
// a marked folder comes back with it. A removal names the recipes it took: none another tab removed first. Each
// write answers at once, and the store shows each list as a write or a reload answers it, and tells its listeners.
// Every request is remembered as it was sent, and one can be refused.
const world = vi.hoisted(() => ({
    server: {folders: [], recipes: []}, state: {}, listeners: [], requests: [], refusal: null, closedTabs: [],
    warnings: [], errors: [], reloads: []
}))

vi.mock('~/store', () => ({
    select: path => world.state[path],
    subscribe: (path, listener) => world.listeners.push(() => listener(world.state[path]))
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
            dispatch: () => {
                Object.assign(world.state, sets)
                world.listeners.forEach(listener => listener())
            }
        }
        return builder
    }
}))
// A label is the translation it asks for, so a test can read what it says.
vi.mock('~/translate', () => ({msg: (key, values) => values ? {key, ...values} : key}))
vi.mock('~/widget/notifications', () => ({
    Notifications: {
        warning: ({message}) => world.warnings.push(message),
        error: ({message}) => world.errors.push(message)
    }
}))
vi.mock('~/widget/tabs/tabActions', () => ({closeTab: recipeId => world.closedTabs.push(recipeId)}))
vi.mock('~/apiRegistry', () => ({
    default: {folder: {
        // A removed folder keeps its row, and with it its id.
        create$: folder => answer(['create', folder], () => {
            if (world.server.folders.some(({id}) => id === folder.id)) {
                throw refused({code: 'FOLDER_EXISTS'})
            }
            world.server.folders = [
                ...world.server.folders,
                {defaultAssetFolder: null, defaultWorkspaceFolder: null, ...structuredClone(folder), name: folder.name.trim()}
            ]
            return visible().folders
        }),
        update$: (id, change) => answer(['update', id, change], () => {
            world.server.folders = world.server.folders.map(folder => folder.id === id ? updated(folder, change) : folder)
            return visible().folders
        })
    }, recipe: {
        move$: (recipes, folderId) => answer(['moveRecipes', recipes, folderId], () => {
            const movedIds = recipes.map(({id}) => id)
            world.server.recipes = world.server.recipes.map(stored => movedIds.includes(stored.id) ? {...stored, folderId} : stored)
            return visible().recipes
        }),
        removeItems$: ({folders, recipes}) => answer(['removeItems', {folders, recipes}], () => {
            const listedIds = visible().recipes.map(({id}) => id)
            const removedIds = recipes.map(recipe => recipe.id ?? recipe).filter(id => listedIds.includes(id))
            world.server.folders = marked(world.server.folders, folders.map(({id}) => id), true)
            world.server.recipes = marked(world.server.recipes, removedIds, true)
            return {...visible(), removedIds}
        }),
        restoreItems$: ({folders, recipes}) => answer(['restoreItems', {folders, recipes}], () => {
            world.server.folders = marked(world.server.folders, folders, false)
            world.server.recipes = marked(world.server.recipes, recipes, false)
            return visible()
        })
    }}
}))
vi.mock('../recipe', () => ({
    forgetRecipeSaveState: () => {},
    startListingRequest: () => ({}),
    mergeListing: (_request, recipes) => ({recipes, listingState: {}}),
    loadFolders$: () => reload('folders'),
    loadRecipes$: () => reload('recipes')
}))

const {actionBuilder} = await import('~/action-builder')
const {createFolder, moveItems, removeItems, renameFolder} = await import('./folderActions')
const {checkHistoryOnListChange, nextRedo, nextUndo, redo, undo} = await import('./listHistory')

describe('undoing and redoing a move', () => {
    // A search reaches into the subfolders, so one move can take recipes out of several folders.
    it('undoes a move by sending each recipe back to its own origin, expecting it in the destination', () => {
        given({recipes: [listed('r1', ''), listed('r2', Y2024.id)]})
        moveItems([recipe('r1', null), recipe('r2', Y2024.id)], MOSAICS.id)

        const sent = sentBy(undo)

        expect(sent).toHaveLength(2)
        expect(sent).toEqual(expect.arrayContaining([
            ['moveRecipes', [{id: 'r1', folderId: MOSAICS.id}], null],
            ['moveRecipes', [{id: 'r2', folderId: MOSAICS.id}], Y2024.id]
        ]))
    })

    it('redoes a move expecting each item at its origin', () => {
        given({recipes: [listed('r1', null)]})
        moveItems([recipe('r1', null), folder(Y2024)], MOZAMBIQUE.id)
        undo()

        const sent = sentBy(redo)

        expect(sent).toHaveLength(2)
        expect(sent).toEqual(expect.arrayContaining([
            ['moveRecipes', [{id: 'r1', folderId: null}], MOZAMBIQUE.id],
            ['update', Y2024.id, {parentId: {from: KENYA.id, to: MOZAMBIQUE.id}}]
        ]))
    })

    it('undoes a folder move with the parent swapped', () => {
        moveItems([folder(Y2024)], MOZAMBIQUE.id)

        expect(sentBy(undo)).toEqual([['update', Y2024.id, {parentId: {from: MOZAMBIQUE.id, to: KENYA.id}}]])
    })

    it('undoes two moves one after the other, each sending its own recipe back', () => {
        given({recipes: [listed('r1', null), listed('r2', null)]})
        moveItems([recipe('r1', null)], MOSAICS.id)
        moveItems([recipe('r2', null)], MOSAICS.id)

        const sent = sentBy(() => {
            undo()
            undo()
        })

        expect(sent).toEqual([
            ['moveRecipes', [{id: 'r2', folderId: MOSAICS.id}], null],
            ['moveRecipes', [{id: 'r1', folderId: MOSAICS.id}], null]
        ])
    })
})

describe('undoing and redoing folder writes', () => {
    // The undo leaves the folder's row in place, so a redo that created it again would be refused as existing.
    it('create folder, undo, redo works', () => {
        const created = {id: 'new', name: 'Tanzania', parentId: KENYA.id}
        createFolder(created)

        const undone = sentBy(undo)
        const redone = sentBy(redo)

        expect(undone).toEqual([['removeItems', {folders: [asSeen(created)], recipes: []}]])
        expect(redone).toEqual([['restoreItems', {folders: [created.id], recipes: []}]])
        expect(shown().folders).toContainEqual(expect.objectContaining(created))
        expect(kinds(history().undo)).toEqual(['createFolder'])
        expect([...world.warnings, ...world.errors]).toEqual([])
    })

    // Nothing is lost: what another tab put into the folder goes and comes back with it.
    it('undo of create folder hides a recipe another tab put into it, and redo brings it back', () => {
        createFolder(TANZANIA)
        elsewhere(recipeAdded('r3', TANZANIA.id))

        undo()
        expect(shown()).toEqual({folders: FOLDERS, recipes: []})

        redo()
        expect(shown().recipes).toEqual([listed('r3', TANZANIA.id)])
    })

    it('undoes a rename typed with spaces using the trimmed stored name', () => {
        renameFolder(KENYA, '  Kenia ')

        expect(sentBy(undo)).toEqual([['update', KENYA.id, {name: {from: 'Kenia', to: KENYA.name}}]])
    })

    // The rename's undo leaves the folder with the name the create's undo expects.
    it('applies create, rename, undo, undo in order', () => {
        const created = {id: 'new', name: 'New', parentId: null}
        createFolder(created)
        renameFolder(created, 'Renamed')

        const sent = sentBy(() => {
            undo()
            undo()
        })

        expect(sent).toEqual([
            ['update', created.id, {name: {from: 'Renamed', to: created.name}}],
            ['removeItems', {folders: [asSeen(created)], recipes: []}]
        ])
    })

    // Another tab's change reaches this one's store; an undo sent from the store would overwrite it.
    it('sends the entry\'s values even after the store changed', () => {
        renameFolder(KENYA, 'Kenia')
        world.state['process.folders'] = world.state['process.folders']
            .map(folder => folder.id === KENYA.id ? {...folder, name: 'Elsewhere'} : folder)

        expect(sentBy(undo)).toEqual([['update', KENYA.id, {name: {from: 'Kenia', to: KENYA.name}}]])
    })
})

describe('undoing and redoing a removal', () => {
    it('undo of a folder removal brings back everything below it', () => {
        const recipes = [listed('r1', Y2024.id), listed('r2', MOSAICS.id)]
        given({recipes})
        removeItems([folder(KENYA)])

        const sent = sentBy(undo)

        expect(sent).toEqual([['restoreItems', {folders: [KENYA.id], recipes: []}]])
        expect(shown()).toEqual({folders: FOLDERS, recipes})
    })

    it('redo hides it again', () => {
        given({recipes: [listed('r1', Y2024.id), listed('r2', MOSAICS.id)]})
        removeItems([folder(KENYA)])
        undo()

        const sent = sentBy(redo)

        expect(sent).toEqual([['removeItems', {folders: [asSeen(KENYA)], recipes: []}]])
        expect(shown()).toEqual({folders: [MOZAMBIQUE], recipes: []})
        expect(kinds(history().undo)).toEqual(['remove'])
    })

    // Nothing is lost: it comes back with the folder at the next undo.
    it('redo of a folder removal hides what another tab put into the folder since', () => {
        removeItems([folder(KENYA)])
        undo()
        elsewhere(recipeAdded('r3', KENYA.id))

        redo()

        expect(shown().recipes).toEqual([])
    })

    // The older steps name items below the folder, which the lists no longer show.
    it('undo after the reload dropped the branch keeps the older steps', () => {
        const nairobi = {id: 'nairobi', name: 'Nairobi', parentId: KENYA.id}
        given({recipes: [listed('r1', null)]})
        createFolder(nairobi)
        moveItems([recipe('r1', null)], KENYA.id)
        removeItems([folder(KENYA)])

        listsReloaded()

        expect(kinds(history().undo)).toEqual(['createFolder', 'move', 'remove'])
        undo()
        undo()
        undo()
        expect(kinds(history().redo)).toEqual(['remove', 'move', 'createFolder'])
        expect(shown()).toEqual({folders: FOLDERS, recipes: [listed('r1', null)]})
    })

    it('restores only the recipes the removal took, not one another tab removed first', () => {
        given({recipes: [listed('r1', null), listed('r2', null)], removedElsewhere: ['r1']})
        removeItems([recipe('r1', null), recipe('r2', null)])

        expect(sentBy(undo)).toEqual([['restoreItems', {folders: [], recipes: ['r2']}]])
    })

    it('redoes a recipe removal only where the recipes are', () => {
        given({recipes: [listed('r1', ''), listed('r2', Y2024.id)]})
        removeItems([recipe('r1', null), recipe('r2', Y2024.id)])
        undo()

        expect(sentBy(redo)).toEqual([
            ['removeItems', {folders: [], recipes: [{id: 'r1', folderId: null}, {id: 'r2', folderId: Y2024.id}]}]
        ])
    })

    it('closes the tabs of the recipes a redo removes again', () => {
        given({recipes: [listed('r1', Y2024.id)]})
        removeItems([recipe('r1', Y2024.id)])
        undo()
        world.closedTabs = []

        redo()

        expect(world.closedTabs).toEqual(['r1'])
    })
})

describe('cutting the stacks at a change made elsewhere', () => {
    it('drops the undo step the change conflicts with and the older ones, and keeps the newer ones', () => {
        given({recipes: [listed('r1', null)]})
        createFolder(TANZANIA)
        moveItems([recipe('r1', null)], TANZANIA.id)
        renameFolder(MOSAICS, 'Composites')

        elsewhere(recipeMoved('r1', KENYA.id))

        expect(kinds(history().undo)).toEqual(['renameFolder'])
    })

    it('drops the redo step the change conflicts with and the ones after it, and keeps the ones before it', () => {
        given({recipes: [listed('r1', null)]})
        renameFolder(MOSAICS, 'Composites')
        moveItems([recipe('r1', null)], KENYA.id)
        createFolder(TANZANIA)
        undo()
        undo()
        undo()

        elsewhere(recipeMoved('r1', MOZAMBIQUE.id))

        expect(kinds(history().redo)).toEqual(['renameFolder'])
    })

    it.each([
        ['renames the folder a recipe was moved to', () => folderChanged(KENYA.id, {name: 'Kenia'})],
        ['saves the recipe moved', () => recipeSaved('r1')],
        ['moves another recipe', () => recipeMoved('r2', KENYA.id)],
        ['creates a recipe', () => recipeAdded('r3', KENYA.id)],
        ['moves the folder renamed', () => folderChanged(MOSAICS.id, {parentId: null})]
    ])('keeps every step when another tab %s', (_case, change) => {
        given({recipes: [listed('r1', null), listed('r2', MOZAMBIQUE.id)]})
        moveItems([recipe('r1', null)], KENYA.id)
        renameFolder(MOSAICS, 'Composites')
        createFolder(TANZANIA)
        undo()

        elsewhere(change())

        expect(kinds(history().undo)).toEqual(['move', 'renameFolder'])
        expect(kinds(history().redo)).toEqual(['createFolder'])
    })

    // The older move expects the recipe where the newer one's undo leaves it, not where the list shows it.
    it('keeps both steps of a recipe moved twice', () => {
        given({recipes: [listed('r1', null)]})
        moveItems([recipe('r1', null)], KENYA.id)
        moveItems([recipe('r1', KENYA.id)], MOZAMBIQUE.id)

        listsReloaded()

        expect(kinds(history().undo)).toEqual(['move', 'move'])
    })

    // The rename changes the case alone: the name it leaves is the folder's own, not one a sibling has taken.
    it('keeps the steps of this tab\'s own writes when they come back as updates', () => {
        given({recipes: [listed('r1', null), listed('r2', Y2024.id)]})
        createFolder(TANZANIA)
        renameFolder(TANZANIA, 'TANZANIA')
        moveItems([recipe('r1', null), folder(MOSAICS)], TANZANIA.id)
        removeItems([recipe('r2', Y2024.id), folder(MOZAMBIQUE)])
        undo()

        listsReloaded()

        expect(kinds(history().undo)).toEqual(['createFolder', 'renameFolder', 'move'])
        expect(kinds(history().redo)).toEqual(['remove'])
    })

    // Names that differ only in case are one name.
    it('the check cuts a folder restore whose name another tab took', () => {
        removeItems([folder(KENYA)])

        elsewhere(folderAdded({name: 'kenya', parentId: null}))

        expect(history().undo).toEqual([])
    })

    it.each([
        ['a recipe move, when the recipe is moved again',
            () => moveItems([recipe('r1', null)], KENYA.id), () => recipeMoved('r1', MOSAICS.id)],
        ['a recipe move, when the recipe is removed',
            () => moveItems([recipe('r1', null)], KENYA.id), () => recipeRemoved('r1')],
        ['a recipe move, when the folder it came from is removed',
            () => moveItems([recipe('r2', MOZAMBIQUE.id)], KENYA.id), () => folderRemoved(MOZAMBIQUE.id)],
        ['a folder move, when the folder is moved again',
            () => moveItems([folder(MOSAICS)], KENYA.id), () => folderChanged(MOSAICS.id, {parentId: null})],
        ['a folder move, when the folder it came from is now inside it',
            () => moveItems([folder(MOSAICS)], KENYA.id), () => folderChanged(Y2024.id, {parentId: MOSAICS.id})],
        ['a folder move, when a folder of its name is where it came from',
            () => moveItems([folder(MOSAICS)], KENYA.id), () => folderAdded({name: ' mosaics', parentId: Y2024.id})],
        ['a rename, when the folder is removed',
            () => renameFolder(MOSAICS, 'Composites'), () => folderRemoved(MOSAICS.id)],
        ['a rename, when the folder is renamed again, if only in case',
            () => renameFolder(MOSAICS, 'Composites'), () => folderChanged(MOSAICS.id, {name: 'COMPOSITES'})],
        ['a rename, when a sibling takes the old name',
            () => renameFolder(MOSAICS, 'Composites'), () => folderAdded({name: 'mosaics', parentId: Y2024.id})],
        ['a folder creation, when the folder is moved',
            () => createFolder(TANZANIA), () => folderChanged(TANZANIA.id, {parentId: KENYA.id})],
        ['a folder creation, when the folder is renamed',
            () => createFolder(TANZANIA), () => folderChanged(TANZANIA.id, {name: 'Tanganyika'})],
        ['a recipe removal, when the recipe is in the list again',
            () => removeItems([recipe('r1', null)]), () => recipeAdded('r1', null)],
        ['a recipe removal, when its folder is removed',
            () => removeItems([recipe('r2', MOZAMBIQUE.id)]), () => folderRemoved(MOZAMBIQUE.id)],
        ['a folder removal, when its parent is removed',
            () => removeItems([folder(MOSAICS)]), () => folderRemoved(Y2024.id)],
        ['a removal of recipes and a folder, when only the folder conflicts',
            () => removeItems([recipe('r1', null), folder(MOSAICS)]), () => folderRemoved(Y2024.id)]
    ])('drops the undo of %s', (_case, action, change) => {
        given({recipes: [listed('r1', null), listed('r2', MOZAMBIQUE.id)]})
        action()
        expect(history().undo).toHaveLength(1)

        elsewhere(change())

        expect(history().undo).toEqual([])
    })

    it.each([
        ['a recipe move, when the recipe is moved from where it was',
            () => moveItems([recipe('r1', null)], KENYA.id), () => recipeMoved('r1', MOSAICS.id)],
        ['a recipe move, when the folder it goes to is removed',
            () => moveItems([recipe('r1', null)], MOSAICS.id), () => folderRemoved(MOSAICS.id)],
        ['a folder move, when the folder it goes to is removed',
            () => moveItems([folder(MOSAICS)], TANZANIA.id), () => folderRemoved(TANZANIA.id)],
        ['a rename, when a sibling takes the new name',
            () => renameFolder(MOSAICS, 'Composites'), () => folderAdded({name: 'Composites', parentId: Y2024.id})],
        ['a folder creation, when a folder takes its name there',
            () => createFolder(TILES), () => folderAdded({name: TILES.name, parentId: TILES.parentId})],
        ['a folder creation, when its parent is removed',
            () => createFolder(TILES), () => folderRemoved(TILES.parentId)],
        ['a folder creation, when the folder exists again',
            () => createFolder(TILES), () => folderAdded({...TILES, name: 'Other'})],
        ['a recipe removal, when the recipe is moved',
            () => removeItems([recipe('r1', null)]), () => recipeMoved('r1', KENYA.id)]
    ])('drops the redo of %s', (_case, action, change) => {
        given({folders: [...FOLDERS, TANZANIA], recipes: [listed('r1', null)]})
        action()
        undo()
        expect(history().redo).toHaveLength(1)

        elsewhere(change())

        expect(history().redo).toEqual([])
    })
})

describe('refusing an undo or redo', () => {
    // The refusal is the first this tab hears of the folder another tab made; the older move goes with the cut.
    it('a refused restore warns with the reason and cuts the stack', () => {
        given({recipes: [listed('r1', null)]})
        moveItems([recipe('r1', null)], MOZAMBIQUE.id)
        removeItems([folder(KENYA)])
        const {label} = nextUndo(history())
        elsewhereUnseen(folderAdded({name: KENYA.name, parentId: null}))
        refuseNext({code: 'FOLDER_NAME_TAKEN'})

        undo()

        expect(world.warnings).toEqual([{
            key: 'process.recipeList.history.refused.undo',
            action: label,
            reason: 'process.recipeList.history.reason.nameTaken'
        }])
        expect(history().undo).toEqual([])
        expect(world.reloads.sort()).toEqual(['folders', 'recipes'])
    })

    it('warns that a redo was refused because what it changes changed in another tab', () => {
        given({recipes: [listed('r1', null)]})
        moveItems([recipe('r1', null)], KENYA.id)
        undo()
        const {label} = nextRedo(history())
        refuseNext({code: 'RECIPE_PLACEMENT_CHANGED', recipeIds: ['r1']})

        redo()

        expect(world.warnings).toEqual([{
            key: 'process.recipeList.history.refused.redo',
            action: label,
            reason: 'process.recipeList.history.reason.changed'
        }])
    })

    it('reports an undo that failed for another cause as an error, with a general reason', () => {
        given({recipes: [listed('r1', null)]})
        removeItems([recipe('r1', null)])
        const {label} = nextUndo(history())
        refuseNext(null)

        undo()

        expect(world.errors).toEqual([{
            key: 'process.recipeList.history.refused.undo',
            action: label,
            reason: 'process.recipeList.history.reason.failed'
        }])
        expect(world.warnings).toEqual([])
    })

    // The refusal is the first this tab hears of the other tab's changes; the reload it starts brings the rest.
    it('drops every undo step at a refused undo, and the redo steps the reloaded lists conflict with', () => {
        given({recipes: [listed('r1', null)]})
        renameFolder(MOSAICS, 'Composites')
        moveItems([recipe('r1', null)], KENYA.id)
        createFolder(TANZANIA)
        undo()
        elsewhereUnseen(recipeMoved('r1', MOZAMBIQUE.id))
        elsewhereUnseen(folderAdded({name: TANZANIA.name, parentId: TANZANIA.parentId}))
        refuseNext({code: 'RECIPE_PLACEMENT_CHANGED', recipeIds: ['r1']})

        undo()

        expect(history().undo).toEqual([])
        expect(history().redo).toEqual([])
        expect(world.warnings).toHaveLength(1)
    })
})

describe('labelling an entry', () => {
    it('names how many recipes and folders a move took, and where to', () => {
        given({recipes: [listed('r1', null)]})

        moveItems([recipe('r1', null), folder(Y2024)], MOZAMBIQUE.id)

        expect(nextUndo(history()).label).toEqual({
            key: 'process.recipeList.history.action.move', kind: 'mixed', recipes: 1, folders: 1, name: Y2024.name, folder: '/Mozambique'
        })
    })

    it('names the one folder a removal took', () => {
        removeItems([folder(MOSAICS)])

        expect(nextUndo(history()).label).toEqual({
            key: 'process.recipeList.history.action.remove', kind: 'folder', recipes: 0, folders: 1, name: MOSAICS.name
        })
    })
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}
const Y2024 = {id: '2024', name: '2024', parentId: KENYA.id}
const MOSAICS = {id: 'mosaics', name: 'Mosaics', parentId: Y2024.id}
const FOLDERS = [KENYA, MOZAMBIQUE, Y2024, MOSAICS]
const TANZANIA = {id: 'tanzania', name: 'Tanzania', parentId: null}
const TILES = {id: 'tiles', name: 'Tiles', parentId: MOSAICS.id}

beforeEach(() => {
    world.state = {}
    world.listeners = []
    world.requests = []
    world.refusal = null
    world.closedTabs = []
    world.warnings = []
    world.errors = []
    world.reloads = []
    given({})
    checkHistoryOnListChange()
})

// The server and this tab's store start out agreeing, apart from recipes another tab already removed.
const given = ({folders = FOLDERS, recipes = [], removedElsewhere = []}) => {
    world.server = {
        folders: structuredClone(folders),
        recipes: recipes.map(recipe => ({...recipe, removed: removedElsewhere.includes(recipe.id)}))
    }
    world.state['process.folders'] = structuredClone(folders)
    world.state['process.recipes'] = structuredClone(recipes)
}

// Another tab's write changes what the server holds, and the push that follows has this tab load both lists again.
const elsewhere = change => {
    elsewhereUnseen(change)
    listsReloaded()
}

// The same before the push arrives: this tab still shows the lists as they were.
const elsewhereUnseen = change =>
    Object.assign(world.server, change(world.server))

const listsReloaded = () => {
    const {folders, recipes} = visible()
    show('process.folders', folders)
    show('process.recipes', recipes)
}

// What another tab's write does to the rows the server stores. A removal marks, and a recipe created for a folder
// that is not visible goes to the root.
const recipeMoved = (recipeId, folderId) => ({recipes}) =>
    ({recipes: recipes.map(stored => stored.id === recipeId ? {...stored, folderId} : stored)})
const recipeSaved = recipeId => ({recipes}) =>
    ({recipes: recipes.map(stored => stored.id === recipeId ? {...stored, name: 'Saved', revision: 2} : stored)})
const recipeAdded = (recipeId, folderId) => ({folders, recipes}) => ({recipes: [
    ...recipes.filter(({id}) => id !== recipeId),
    listed(recipeId, isVisibleFolder(folders, folderId) ? folderId : null)
]})
const recipeRemoved = recipeId => ({recipes}) =>
    ({recipes: marked(recipes, [recipeId], true)})
const folderChanged = (folderId, values) => ({folders}) =>
    ({folders: folders.map(stored => stored.id === folderId ? {...stored, ...values} : stored)})
const folderAdded = ({id, name, parentId}) => ({folders}) => {
    const addedId = id ?? `added-${folders.length}`
    return {folders: [...folders.filter(stored => stored.id !== addedId), {id: addedId, name, parentId}]}
}
const folderRemoved = folderId => ({folders}) =>
    ({folders: marked(folders, [folderId], true)})

const history = () => world.state['process.listHistory']

const kinds = stack => stack.map(({kind}) => kind)

// The lists this tab shows.
const shown = () => ({folders: world.state['process.folders'], recipes: world.state['process.recipes']})

// A recipe as the store lists it, and the items a list action takes: what each is, and the folder holding it.
const listed = (id, folderId) => ({id, folderId})
const recipe = (id, folderId) => ({kind: 'recipe', id, folderId})
const folder = folder => ({kind: 'folder', id: folder.id, folderId: folder.parentId, folder})

// A folder as a removal expects to find it.
const asSeen = ({id, name, parentId}) => ({id, name, parentId})

const sentBy = operation => {
    const before = world.requests.length
    operation()
    return world.requests.slice(before)
}

// The next request, or the next of one kind, fails with this response, as a refusal (a code) or a server
// failure (none) does.
const refuseNext = (response, kind) => {
    world.refusal = {kind, error: refused(response)}
}

const refused = response => Object.assign(new Error('refused'), {response})

// Sent when subscribed to, as an HTTP request is.
const answer = (request, respond = () => undefined) => defer(() => {
    world.requests.push(structuredClone(request))
    const refusal = world.refusal && (!world.refusal.kind || world.refusal.kind === request[0]) ? world.refusal : null
    if (refusal) {
        world.refusal = null
    }
    return refusal ? throwError(() => refusal.error) : of(respond())
})

const reload = list => defer(() => {
    world.reloads.push(list)
    show(`process.${list}`, visible()[list])
    return EMPTY
})

const visible = () => visibleLists(world.server)

const marked = (stored, ids, removed) =>
    stored.map(item => ids.includes(item.id) ? {...item, removed} : item)

const show = (path, value) =>
    actionBuilder('SHOW').set(path, value).dispatch()

const updated = (folder, {name, parentId}) => ({
    ...folder,
    ...(name && {name: name.to.trim()}),
    ...(parentId && {parentId: parentId.to})
})
