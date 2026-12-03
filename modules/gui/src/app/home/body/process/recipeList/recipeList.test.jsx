import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const {confirms, createFolder, crudItems, dispatched, folderForms, listItems, moveItems, removeItems, renameFolder, warnings} = vi.hoisted(() => ({
    confirms: [], createFolder: vi.fn(), crudItems: [], dispatched: [], folderForms: [], listItems: [],
    moveItems: vi.fn(), removeItems: vi.fn(), renameFolder: vi.fn(), warnings: []
}))

vi.mock('~/connect', () => ({connect: () => Component => Component}))
vi.mock('~/store', () => ({select: () => undefined}))
vi.mock('~/translate', () => ({
    msg: (key, values = {}) => [key, ...Object.entries(values).map(([name, value]) => `${name}=${value}`)].join(' ')
}))
vi.mock('~/widget/tooltip', () => ({Tooltip: ({msg, children}) => <span data-tooltip={msg}>{children}</span>}))
vi.mock('~/widget/portal', () => ({Portal: ({children}) => children}))
vi.mock('~/widget/keybinding', () => ({Keybinding: ({children}) => children}))
vi.mock('../createRecipe', () => ({
    CreateRecipe: ({onCreateFolder}) => <button onClick={onCreateFolder}>process.folder.add</button>
}))
vi.mock('../recipeTypeRegistry', () => ({
    getRecipeType: type => ({labels: {name: type}}),
    listRecipeTypes: () => []
}))
// The folder form and the confirmation list pull in the whole form stack, which this test never uses.
vi.mock('./folderForm', () => ({
    FolderForm: props => {
        folderForms.push(props)
        return null
    }
}))
vi.mock('./folderActions', () => ({createFolder, itemsToMove: items => items, moveItems, removeItems, renameFolder}))
vi.mock('./recipeListConfirm', () => ({
    RecipeListConfirm: props => {
        confirms.push(props)
        return null
    }
}))
vi.mock('./historyButtons', () => ({HistoryButtons: () => <span data-history-buttons/>}))
vi.mock('../recipe', async () => {
    const {NEVER} = await import('rxjs')
    return {loadFolders$: () => NEVER, loadRecipes$: () => NEVER}
})
vi.mock('~/widget/searchBox', () => ({
    SearchBox: ({onSearchValue}) => <input data-search onChange={event => onSearchValue(event.target.value)}/>
}))
vi.mock('~/widget/fastList', () => ({
    FastList: ({items, itemKey, itemRenderer}) =>
        items.map(item => <div key={itemKey(item)}>{itemRenderer(item, false)}</div>)
}))
vi.mock('~/widget/listItem', () => ({
    ListItem: ({children, drag$, dragValue, hovered, onClick}) => {
        listItems.push({drag$, dragValue, hovered})
        return <div data-row onClick={onClick}>{children}</div>
    }
}))
vi.mock('~/widget/crudItem', () => ({
    CrudItem: props => {
        crudItems.push(props)
        return <div data-name>{props.description}</div>
    }
}))
// The real dialog renders through a portal that this isolated test has no root for.
vi.mock('~/widget/confirm', () => ({
    Confirm: ({children, disabled, message, onConfirm}) =>
        <div>
            <span data-dialog-message>{message}</span>
            {children}
            <button data-confirm disabled={disabled} onClick={onConfirm}>confirm</button>
        </div>
}))
vi.mock('~/widget/notifications', () => ({
    Notifications: {
        warning: message => warnings.push(message),
        error: message => warnings.push(message)
    }
}))
vi.mock('~/action-builder', () => ({
    actionBuilder: type => {
        const action = {type, changes: []}
        const builder = {
            set: (path, value) => (action.changes.push(['set', String(path), value]), builder),
            del: path => (action.changes.push(['del', String(path)]), builder),
            dispatch: () => dispatched.push(action)
        }
        return builder
    }
}))

import {RecipeList} from './recipeList'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}
const Y2024 = {id: '2024', name: 'Kenya_2024', parentId: 'kenya'}
const MOSAICS = {id: 'mosaics', name: 'Mosaics_2024', parentId: '2024'}
const EMPTY = {id: 'empty', name: 'Empty', parentId: 'kenya'}
const folders = [KENYA, MOZAMBIQUE, Y2024, EMPTY, MOSAICS]

const AT_ROOT = {id: 'r1', name: 'kenya_draft', type: 'MOSAIC', folderId: null, updateTime: '2026-01-01'}
const ALSO_AT_ROOT = {id: 'r3', name: 'mosaic_draft', type: 'CCDC', folderId: null, updateTime: '2026-01-03'}
const IN_2024 = {id: 'r2', name: 'nairobi_mosaic', type: 'TIME_SERIES', folderId: '2024', updateTime: '2026-01-02'}
const recipes = [AT_ROOT, ALSO_AT_ROOT, IN_2024]

let container
let mounted

// Returns a rerender, for a store change that reaches the list while it is on screen.
const mount = (props = {}) => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const render = renderedProps => act(() => root.render(
        <RecipeList
            folders={folders}
            recipes={recipes}
            folderId={null}
            filterValue=''
            filterValues={[]}
            selectedIds={[]}
            onClick={() => {}}
            {...renderedProps}
        />
    ))
    render(props)
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
    })
    return changes => render({...props, ...changes})
}

// A folder row and a recipe row both carry their name in the description; only a recipe row has a title.
const rowNames = () => [...container.querySelectorAll('[data-name]')].map(row => row.textContent)

const rowFor = name => crudItems.find(props => props.description === name)

// A dialog renders through a portal, outside the container this test mounted into.
const confirm = () => act(() => document.querySelector('[data-confirm]').click())

const button = label => [...document.querySelectorAll('button')].find(({textContent}) => textContent.includes(label))

const editMode = () => act(() => button('process.recipeList.selecting.label').click())

const dialogMessage = () => document.querySelector('[data-dialog-message]').textContent

const navigations = () =>
    dispatched.filter(({type}) => type === 'NAVIGATE_TO_FOLDER').map(({changes}) => changes[0])

// The rows the open dialog lists, and those of them it has ticked.
const dialogRowIds = () => confirms.at(-1).items.map(({id}) => id)

const confirmedRowIds = () => {
    const {items, isSelected} = confirms.at(-1)
    return items.map(({id}) => id).filter(id => isSelected(id))
}

// The items a list action is handed: what each is, and the folder holding it.
const recipeItem = recipe => ({kind: 'recipe', id: recipe.id, folderId: recipe.folderId})
const folderItem = folder => ({kind: 'folder', id: folder.id, folderId: folder.parentId, folder})

// What a move was handed: each item with the folder it comes from, and where they all go.
const lastMove = () => {
    const [items, folderId] = moveItems.mock.lastCall
    return {items: items.map(({kind, id, folderId}) => ({kind, id, from: folderId})), to: folderId}
}

beforeEach(() => {
    mounted = []
    confirms.length = 0
    crudItems.length = 0
    folderForms.length = 0
    dispatched.length = 0
    listItems.length = 0
    warnings.length = 0
    moveItems.mockReset()
    removeItems.mockReset()
    createFolder.mockReset()
    renameFolder.mockReset()
})

afterEach(() => {
    mounted.forEach(unmount => unmount())
})

describe('RecipeList', () => {
    it('shows the folders and the recipes of the open folder, folders first', () => {
        mount()

        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'mosaic_draft', 'kenya_draft'])
    })

    it('shows the contents of the folder it was told to open', () => {
        mount({folderId: '2024'})

        expect(rowNames()).toEqual(['Mosaics_2024', 'nairobi_mosaic'])
    })

    it('opens the folder that was clicked, and clears the search', () => {
        mount()

        act(() => container.querySelectorAll('[data-row]')[0].click())

        const navigation = dispatched.find(({type}) => type === 'NAVIGATE_TO_FOLDER')
        expect(navigation.changes).toContainEqual(['set', 'process.folderId', 'kenya'])
        expect(navigation.changes).toContainEqual(['set', 'process.filterValue', ''])
    })

    it('finds a recipe of a subfolder by its name, and names the folder holding it', () => {
        mount({filterValue: 'nairobi', filterValues: ['nairobi']})

        expect(rowNames()).toEqual(['Kenya/Kenya_2024/nairobi_mosaic'])
    })

    it('a folder row counts only what sits directly in it', () => {
        mount()

        expect(rowFor(KENYA.name).metadata).toBe('process.folder.folderCount count=2 · process.folder.description count=0')
    })

    it('a list inside a folder removed elsewhere moves to the nearest folder still listed', () => {
        const rerender = mount({folderId: MOSAICS.id})

        rerender({folders: folders.filter(({id}) => ![Y2024.id, MOSAICS.id].includes(id))})

        expect(navigations()).toEqual([['set', 'process.folderId', KENYA.id]])
    })

    it('a list stays in its folder when the folders change and still list it', () => {
        const rerender = mount({folderId: Y2024.id})

        rerender({folders: [...folders, {id: 'tanzania', name: 'Tanzania', parentId: null}]})

        expect(navigations()).toEqual([])
    })

    it('a list opened in a folder that is no longer listed starts at the root', () => {
        mount({folderId: MOSAICS.id, folders: folders.filter(({id}) => ![Y2024.id, MOSAICS.id].includes(id))})

        expect(navigations()).toEqual([['del', 'process.folderId']])
    })

    it.each([
        ['at the root', null],
        ['in a folder still listed', Y2024.id]
    ])('a list opened %s stays there', (_place, folderId) => {
        mount({folderId})

        expect(navigations()).toEqual([])
    })
})

describe('removing', () => {
    it('the folder trash button opens the selection dialog with that folder', () => {
        mount()

        act(() => rowFor(KENYA.name).onRemove())

        expect(dialogRowIds()).toEqual([KENYA.id])
        expect(confirmedRowIds()).toEqual([KENYA.id])
        expect(removeItems).not.toHaveBeenCalled()
    })

    // The removal sends the name and parent it is handed, and the server refuses it if they changed.
    it('confirming removes the folder with its contents', () => {
        mount()
        act(() => rowFor(KENYA.name).onRemove())

        confirm()

        expect(removeItems).toHaveBeenCalledTimes(1)
        expect(removeItems).toHaveBeenCalledWith([folderItem(KENYA)])
        expect(warnings).toEqual([])
    })

    it('the dialog says what goes by kind', () => {
        mount()
        act(() => rowFor(KENYA.name).onRemove())
        expect(dialogMessage()).toBe('process.recipeList.remove.confirm kind=folder recipes=0 folders=1')

        mounted.pop()()
        mount({selectedIds: [MOZAMBIQUE.id, AT_ROOT.id]})
        editMode()
        act(() => button('process.recipe.remove.label').click())
        expect(dialogMessage()).toBe('process.recipeList.remove.confirm kind=mixed recipes=1 folders=1')
    })

    it('confirms the original placement when a single recipe moves while the dialog is open', () => {
        const rerender = mount()
        act(() => rowFor(AT_ROOT.name).onRemove())
        rerender({recipes: recipes.map(recipe => recipe.id === AT_ROOT.id ? {...recipe, folderId: KENYA.id} : recipe)})

        expect(dialogRowIds()).toEqual([AT_ROOT.id])
        confirm()
        expect(removeItems).toHaveBeenCalledWith([recipeItem(AT_ROOT)])
    })
})

describe('selection mode', () => {
    const selectedIds = () => {
        const selection = dispatched.filter(({type}) => type === 'SET_SELECTED_IDS').pop()
        return selection ? selection.changes[0][2] : []
    }

    const selectionsDuring = action => {
        const before = dispatched.length
        action()
        return dispatched.slice(before).filter(({type}) => type === 'SET_SELECTED_IDS').map(({changes}) => changes[0][2])
    }

    // The root shows its two folders and its two recipes.
    const SHOWN_IDS = [KENYA.id, MOZAMBIQUE.id, AT_ROOT.id, ALSO_AT_ROOT.id]

    it('labels the selection mode button Select and the select-all toggle All', () => {
        mount()
        expect(button('process.recipeList.selecting.label').querySelector('[data-icon="check"]')).not.toBeNull()

        editMode()

        expect(button('process.recipeList.selecting.label')).toBeDefined()
        expect(button('process.recipeList.selectAll.label')).toBeDefined()
        expect(button('process.recipeList.selecting.label').querySelector('[data-icon="xmark"]')).not.toBeNull()
    })

    it('describes the toggle as selecting everything shown until all of it is selected, then as clearing it', () => {
        const toggleTip = () => button('process.recipeList.selectAll.label').closest('[data-tooltip]').dataset.tooltip

        mount({selectedIds: [AT_ROOT.id]})
        editMode()
        expect(toggleTip()).toBe('process.recipeList.selectAll.tooltip.select')

        mounted.pop()()
        mount({selectedIds: SHOWN_IDS})
        editMode()
        expect(toggleTip()).toBe('process.recipeList.selectAll.tooltip.deselect')
    })

    it('highlights the toggle only once everything shown is selected', () => {
        const highlighted = () => /_highlight_/.test(button('process.recipeList.selectAll.label').className)

        mount({selectedIds: [AT_ROOT.id]})
        editMode()
        expect(highlighted()).toBe(false)

        mounted.pop()()
        mount({selectedIds: SHOWN_IDS})
        editMode()
        expect(highlighted()).toBe(true)
    })

    it('selects a folder instead of opening it', () => {
        mount()

        editMode()
        act(() => container.querySelectorAll('[data-row]')[0].click())

        expect(selectedIds()).toEqual([KENYA.id])
        expect(dispatched.some(({type}) => type === 'NAVIGATE_TO_FOLDER')).toBe(false)
    })

    it('is open to folders when there are no recipes', () => {
        mount({recipes: []})

        editMode()

        expect(button('process.recipeList.selectAll.label')).toBeDefined()
    })

    it('hides the history buttons in selection mode', () => {
        mount()
        expect(document.querySelector('[data-history-buttons]')).not.toBeNull()

        editMode()

        expect(document.querySelector('[data-history-buttons]')).toBeNull()
    })

    it('opens the folder again once selection mode is off', () => {
        mount()

        act(() => container.querySelectorAll('[data-row]')[0].click())

        expect(dispatched.some(({type}) => type === 'NAVIGATE_TO_FOLDER')).toBe(true)
    })

    it('ends selection mode once the selection has been removed', () => {
        mount({selectedIds: [AT_ROOT.id]})

        editMode()
        act(() => button('process.recipe.remove.label').click())
        confirm()

        expect(removeItems).toHaveBeenCalledWith([recipeItem(AT_ROOT)])
        expect(button('process.recipe.remove.label')).toBeUndefined()
    })

    // A search reaches below the folder it finds, so all of it can be selected at once.
    it('select all with a folder and items below it lists only the folder', () => {
        mount({filterValue: '2024', filterValues: ['2024'], selectedIds: [Y2024.id, MOSAICS.id, IN_2024.id]})

        editMode()
        act(() => button('process.recipe.remove.label').click())

        expect(dialogRowIds()).toEqual([Y2024.id])
        expect(confirmedRowIds()).toEqual([Y2024.id])
    })

    // One removal, so a single undo puts all of it back.
    it('removes the folders and recipes of a selection together', () => {
        mount({selectedIds: [MOZAMBIQUE.id, AT_ROOT.id]})

        editMode()
        act(() => button('process.recipe.remove.label').click())
        confirm()

        expect(removeItems).toHaveBeenCalledTimes(1)
        expect(removeItems.mock.lastCall[0]).toEqual(expect.arrayContaining([folderItem(MOZAMBIQUE), recipeItem(AT_ROOT)]))
        expect(removeItems.mock.lastCall[0]).toHaveLength(2)
    })

    it('selects the folders and the recipes together', () => {
        mount()

        editMode()
        act(() => button('process.recipeList.selectAll.label').click())

        expect(selectedIds().sort()).toEqual([...SHOWN_IDS].sort())
    })

    it('selects the rest of what is shown when only part of it is selected', () => {
        mount({selectedIds: [AT_ROOT.id]})

        editMode()
        act(() => button('process.recipeList.selectAll.label').click())

        expect(selectedIds().sort()).toEqual([...SHOWN_IDS].sort())
    })

    it('clears the selection when everything shown is selected', () => {
        mount({selectedIds: SHOWN_IDS})
        editMode()

        const selections = selectionsDuring(() => act(() => button('process.recipeList.selectAll.label').click()))

        expect(selections).toEqual([[]])
    })
})

describe('drag and drop', () => {
    // Holding the pointer over the target leaves the rows of that render in listItems, and nothing else.
    const dragOver = (draggedId, target) => {
        const row = listItems.find(({dragValue}) => dragValue?.id === draggedId)
        vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
        act(() => row.drag$.next({dragging: true, value: row.dragValue, coords: {x: 1, y: 1}}))
        listItems.length = 0
        act(() => row.drag$.next({coords: {x: 2, y: 2}}))
        return row
    }

    const drop = (draggedId, target) => {
        const row = dragOver(draggedId, target)
        act(() => row.drag$.next({dragging: false}))
    }

    const dropTarget = folderId => container.querySelector(`[data-drop-folder-id="${folderId}"]`)

    const hoveredIds = () => listItems.filter(({hovered}) => hovered).map(({dragValue}) => dragValue.id)

    it('hovers the folder the drop would land in, and nothing else', () => {
        mount()

        dragOver(AT_ROOT.id, dropTarget(KENYA.id))

        expect(hoveredIds()).toEqual([KENYA.id])
    })

    it('hovers nothing while the pointer is over what cannot take the drop', () => {
        mount()

        dragOver(AT_ROOT.id, container)

        expect(hoveredIds()).toEqual([])
    })

    it('moves a recipe into the folder it is dropped on', () => {
        mount()

        drop(AT_ROOT.id, dropTarget(KENYA.id))

        expect(lastMove()).toEqual({items: [{kind: 'recipe', id: AT_ROOT.id, from: null}], to: KENYA.id})
    })

    it('moves nothing when the drag is cancelled over a target, and hovers nothing after', () => {
        mount()
        const row = dragOver(AT_ROOT.id, dropTarget(KENYA.id))
        listItems.length = 0

        act(() => row.drag$.next({dragging: false, cancelled: true}))

        expect(moveItems).not.toHaveBeenCalled()
        expect(hoveredIds()).toEqual([])
    })

    it('moves nothing when the drop is outside every target', () => {
        mount()

        drop(AT_ROOT.id, container)

        expect(moveItems).not.toHaveBeenCalled()
    })

    it('moves a folder to the root when it is dropped on home', () => {
        mount({folderId: KENYA.id})

        drop(Y2024.id, container.querySelector('[data-drop-home] button'))

        expect(lastMove()).toEqual({items: [{kind: 'folder', id: Y2024.id, from: KENYA.id}], to: null})
    })

    it('moves no folder into one of its own subfolders', () => {
        mount({filterValue: '2024', filterValues: ['2024']})

        drop(Y2024.id, dropTarget(MOSAICS.id))

        expect(moveItems).not.toHaveBeenCalled()
    })

    // A search reaches into the subfolders, so a recipe dragged from its results may come from any of
    // them, and the way back has to know which.
    it('tells the move the folder the recipe comes from', () => {
        mount({filterValue: 'mosaic', filterValues: ['mosaic']})

        drop(IN_2024.id, dropTarget(MOSAICS.id))

        expect(lastMove().items).toEqual([{kind: 'recipe', id: IN_2024.id, from: Y2024.id}])
    })

    it('offers no drag in selection mode', () => {
        mount()
        listItems.length = 0

        act(() => button('process.recipeList.selecting.label').click())

        expect(listItems.length).toBeGreaterThan(0)
        expect(listItems.every(({drag$}) => !drag$)).toBe(true)
    })
})

// Folders are told apart by where they are, as files are: only a folder beside it can make a name taken.
describe('naming a folder', () => {
    it('takes a new folder\'s name as taken only by the folders beside it', () => {
        mount({folderId: KENYA.id})

        act(() => button('process.folder.add').click())

        expect(takenNames()).toEqual(['empty', 'kenya_2024'])
    })

    it('takes a name as taken whatever the spaces around it', () => {
        mount({folders: [...folders, {id: 'spaced', name: ' Spaced ', parentId: null}]})

        act(() => button('process.folder.add').click())

        expect(takenNames()).toContain('spaced')
    })

    it('leaves a folder its own name, and checks a new one against the folders beside it', () => {
        mount()

        act(() => rowFor('Kenya').onEdit())

        expect(takenNames()).toEqual(['mozambique'])
    })
})

describe('applying the folder form', () => {
    it('creates a folder named in the form for a new folder, and renames an existing one', () => {
        mount()
        act(() => button('process.folder.add').click())
        const {folder: fresh, onApply: applyNew} = folderForms[folderForms.length - 1]

        act(() => applyNew({id: fresh.id, name: 'Tanzania'}))

        expect(createFolder).toHaveBeenCalledWith({...fresh, name: 'Tanzania'})
        expect(renameFolder).not.toHaveBeenCalled()

        act(() => rowFor('Mozambique').onEdit())
        act(() => folderForms[folderForms.length - 1].onApply({id: MOZAMBIQUE.id, name: 'Moçambique'}))

        expect(renameFolder).toHaveBeenCalledWith(MOZAMBIQUE, 'Moçambique')
        expect(createFolder).toHaveBeenCalledTimes(1)
    })

    // Another tab's removal reaches the list while the form is open. Creating the folder again would bring
    // back what that tab removed; a rename is refused by the server as gone.
    it('renames a folder removed while its form is open, and creates none', () => {
        const rerender = mount()
        act(() => rowFor('Mozambique').onEdit())
        rerender({folders: folders.filter(({id}) => id !== MOZAMBIQUE.id)})

        act(() => folderForms.at(-1).onApply({id: MOZAMBIQUE.id, name: 'Moçambique'}))

        expect(renameFolder).toHaveBeenCalledWith(MOZAMBIQUE, 'Moçambique')
        expect(createFolder).not.toHaveBeenCalled()
    })
})

const takenNames = () => [...folderForms[folderForms.length - 1].folderNames].sort()
