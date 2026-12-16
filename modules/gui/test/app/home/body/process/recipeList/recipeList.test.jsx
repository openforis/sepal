import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {showRecipeTypes} from '~/app/home/body/process/createRecipe'
import * as folderActions from '~/app/home/body/process/recipeList/folderActions'
import * as folderForm from '~/app/home/body/process/recipeList/folderForm'
import {RecipeList} from '~/app/home/body/process/recipeList/recipeList'
import * as confirmation from '~/app/home/body/process/recipeList/recipeListConfirm'
import selectionStyles from '~/app/home/body/process/recipeList/selectionButtons.module.css'
import {select} from '~/store'
import confirmStyles from '~/widget/confirm.module.css'
import * as crudItem from '~/widget/crudItem'
import * as fastList from '~/widget/fastList'
import * as listItem from '~/widget/listItem'
import {published$} from '~/widget/notificationPublisher'
import {Panel} from '~/widget/panel/panel'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'
import {stubTooltipTexts} from '~test/widget/tooltipTexts.test.fixtures'

import {registerPanelRecipeTypes, stubPanelFunctions} from '../recipeSession/panelDependencies.test.fixtures'

const confirms = [], crudItems = [], fastLists = [], folderForms = [], listItems = [], warnings = []
const createFolder = vi.fn(), moveItems = vi.fn(), removeItems = vi.fn(), renameFolder = vi.fn()

stubMessages((key, values = {}) => [key, ...Object.entries(values).map(([name, value]) => `${name}=${value}`)].join(' '))
stubTooltipTexts()

registerPanelRecipeTypes(() => ['MOSAIC', 'CCDC', 'TIME_SERIES'].map(id => ({id, labels: {name: id}})))
stubPanelFunctions(folderActions, {createFolder, moveItems, removeItems, renameFolder})
// The list's dialogs are modal panels, as the real ones are, so they cover the list.
stubPanelFunctions(folderForm, {FolderForm: props => {
    folderForms.push(props)
    return <Panel placement='modal'><div/></Panel>
}})
stubPanelFunctions(confirmation, {RecipeListConfirm: props => {
    confirms.push(props)
    return <Panel placement='modal'><div/></Panel>
}})
stubPanelFunctions(fastList, {
    FastList: props => {
        fastLists.push(props)
        const {items, itemKey, itemRenderer} = props
        return items.map(item => <div key={itemKey(item)}>{itemRenderer(item, false)}</div>)
    }
})
// Exercise row events at the list boundary, independent of pointer geometry.
stubPanelFunctions(listItem, {
    ListItem: ({children, drag$, dragValue, hovered, onClick}) => {
        listItems.push({drag$, dragValue, hovered})
        return <div data-row onClick={onClick}>{children}</div>
    }
})
stubPanelFunctions(crudItem, {
    CrudItem: props => {
        crudItems.push(props)
        return <div data-name>{props.description}</div>
    }
})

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
let mounted, notifications, hitTest

// Returns a rerender, for a store change that reaches the list while it is on screen.
const mount = (props = {}) => {
    const root = guiRoot({process: {
        folders, recipes, folderId: null, filterValue: '', filterValues: [], selectedIds: [],
        listHistory: {undo: [{kind: 'move', label: 'Move a recipe'}], redo: []},
        ...props
    }})
    container = root.container
    root.render(<RecipeList onClick={() => {}}/>)
    mounted.push(root.dispose)
    return changes => act(() => actionBuilder('UPDATE_RECIPE_LIST')
        .assign('process', changes)
        .dispatch())
}

// A folder row and a recipe row both carry their name in the description; only a recipe row has a title.
const rowNames = () => [...container.querySelectorAll('[data-name]')].map(row => row.textContent)

const rowFor = name => crudItems.find(props => props.description === name)

const confirm = () => act(() => button('widget.confirm.label').click())

const button = label => [...document.querySelectorAll('button')].find(({textContent}) => textContent.includes(label))

const editMode = (selectedIds = []) => {
    act(() => button('process.recipeList.selecting.label').click())
    if (selectedIds.length) {
        act(() => actionBuilder('SELECT_RECIPE_ROWS').set('process.selectedIds', selectedIds).dispatch())
    }
}

// The list searches once the box has been still this long.
const SEARCH_DEBOUNCE_MS = 250

// Only selection mode offers to remove what is selected.
const inSelectionMode = () => !!button('process.recipe.remove.label')

const dialogMessage = () => document.querySelector(`.${confirmStyles.message}`).textContent

const openNewMenu = () =>
    act(() => container.querySelector('[data-icon="chevron-down"]').closest('button').click())

const openNewFolder = () => {
    openNewMenu()
    const folderOption = [...document.querySelectorAll('[data-hook="option"]')]
        .find(({textContent}) => textContent === 'process.folder.add')
    act(() => folderOption.click())
}

// The rows the open dialog lists, and those of them it has ticked.
const dialogRowIds = () => confirms.at(-1).items.map(({id}) => id)

const confirmedRowIds = () => {
    const {items, isSelected} = confirms.at(-1)
    return items.map(({id}) => id).filter(id => isSelected(id))
}

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

const searchInput = () => container.querySelector('input')

// New recipe draws a FastList of its own, of recipe types.
const recipeFastList = () => fastLists.findLast(({items}) => items.every(item => item.kind))

// The list calls onRight, onEnter and onSpace with the row its keyboard pointer is on.
const pressRightOn = name => {
    const {onRight} = recipeFastList()
    act(() => onRight(listedItem(name)))
}

const pressEnterOn = name => {
    const {onEnter} = recipeFastList()
    act(() => onEnter(listedItem(name)))
}

const pressSpaceOn = name => {
    const {onSpace} = recipeFastList()
    act(() => onSpace(listedItem(name)))
}

const listedItem = name =>
    recipeFastList().items.find(item => (item.folder ?? item.recipe).name === name)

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
    fastLists.length = 0
    folderForms.length = 0
    listItems.length = 0
    warnings.length = 0
    notifications = published$.subscribe(notification => warnings.push(notification))
    moveItems.mockReset()
    removeItems.mockReset()
    createFolder.mockReset()
    renameFolder.mockReset()
})

afterEach(() => {
    mounted.reverse().forEach(unmount => unmount())
    notifications.unsubscribe()
    hitTest?.mockRestore()
    hitTest = null
    vi.useRealTimers()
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
        mount({filterValue: 'kenya', filterValues: ['kenya']})

        act(() => container.querySelectorAll('[data-row]')[0].click())

        expect(select('process.folderId')).toBe(KENYA.id)
        expect(select('process.filterValue')).toBe('')
        expect(select('process.filterValues')).toEqual([])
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

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('a list stays in its folder when the folders change and still list it', () => {
        const rerender = mount({folderId: Y2024.id})

        rerender({folders: [...folders, {id: 'tanzania', name: 'Tanzania', parentId: null}]})

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('a list opened in a folder that is no longer listed starts at the root', () => {
        mount({folderId: MOSAICS.id, folders: folders.filter(({id}) => ![Y2024.id, MOSAICS.id].includes(id))})

        expect(select('process.folderId')).toBeUndefined()
    })

    it.each([
        ['at the root', null],
        ['in a folder still listed', Y2024.id]
    ])('a list opened %s stays there', (_place, folderId) => {
        mount({folderId})

        expect(select('process.folderId')).toBe(folderId)
    })
})

describe('under an application dialog', () => {
    it('Ctrl+Z does not undo while the New recipe dialog is open, with the focus out of its fields', () => {
        mount()
        act(() => showRecipeTypes())
        act(() => document.activeElement.blur())

        const event = new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true, cancelable: true})
        act(() => document.dispatchEvent(event))

        expect(select('process.listHistory')).toEqual({undo: [{kind: 'move', label: 'Move a recipe'}], redo: []})
        expect(event.defaultPrevented).toBe(false)
    })
})

describe('arrow keys', () => {
    it('Right opens the folder under the keyboard pointer', () => {
        mount()

        pressRightOn('Kenya')

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('Enter opens the folder under the keyboard pointer', () => {
        mount()

        pressEnterOn('Kenya')

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('Right on a recipe row stays in the folder', () => {
        mount()

        pressRightOn('kenya_draft')

        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'mosaic_draft', 'kenya_draft'])
    })

    it('Left opens the parent folder', () => {
        mount({folderId: Y2024.id})

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('Left asks the list to start on the folder it left', () => {
        mount({folderId: Y2024.id})

        press('ArrowLeft')

        const {items, startKeyboardAt} = recipeFastList()
        expect(items.filter(startKeyboardAt).map(({id}) => id)).toEqual([Y2024.id])
    })

    it('a search after Left starts with no pointer', () => {
        vi.useFakeTimers()
        try {
            mount({folderId: Y2024.id})
            press('ArrowLeft')

            act(() => {
                const input = container.querySelector('input')
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'kenya')
                input.dispatchEvent(new Event('input', {bubbles: true}))
            })
            act(() => vi.advanceTimersByTime(250))

            expect(recipeFastList().startKeyboardAt).toBeFalsy()
        } finally {
            vi.useRealTimers()
        }
    })

    it('a click into a folder starts with no pointer', () => {
        mount({folderId: Y2024.id})
        press('ArrowLeft')

        act(() => [...container.querySelectorAll('[data-row]')].find(row => row.textContent === 'Kenya_2024').click())

        expect(recipeFastList().startKeyboardAt).toBeFalsy()
    })

    it('Left from a top-level folder opens Home', () => {
        mount({folderId: KENYA.id})

        press('ArrowLeft')

        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'mosaic_draft', 'kenya_draft'])
    })

    it('Left leaves an empty folder', () => {
        mount({folderId: EMPTY.id})

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('Left stays in a search box with text', () => {
        mount({folderId: Y2024.id, filterValue: 'mos', filterValues: ['mos']})

        act(() => container.querySelector('input').dispatchEvent(
            new KeyboardEvent('keydown', {key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true})
        ))

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('Left does nothing while a search is open, wherever the focus is', () => {
        mount({folderId: KENYA.id, filterValue: 'mos', filterValues: ['mos']})

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('Right does nothing while a search is open', () => {
        mount({filterValue: '2024', filterValues: ['2024']})

        pressRightOn('Kenya_2024')

        expect(select('process.folderId')).toBeNull()
    })

    it('Left and Right do nothing in selection mode', () => {
        mount({folderId: Y2024.id})
        editMode()

        press('ArrowLeft')
        pressRightOn('Mosaics_2024')

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('Left and Right do nothing while a popup is open', () => {
        mount({folderId: Y2024.id})
        openNewMenu()

        press('ArrowLeft')
        pressRightOn('Mosaics_2024')

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('Left does nothing while the New recipe dialog is open', () => {
        mount({folderId: Y2024.id})
        act(() => showRecipeTypes())

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('Left does nothing while the new-folder form is open', () => {
        mount({folderId: Y2024.id})
        openNewFolder()

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(Y2024.id)
    })
})

describe('the search box', () => {
    it('takes a character typed while no text field has focus', () => {
        mount({folderId: KENYA.id})
        act(() => searchInput().blur())

        press('m')

        expect(searchInput().value).toBe('m')
        expect(document.activeElement).toBe(searchInput())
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
        mount()
        editMode([MOZAMBIQUE.id, AT_ROOT.id])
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
    const selectedIds = () => select('process.selectedIds')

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
        const toggleTip = () => JSON.parse(button('process.recipeList.selectAll.label').closest('[data-tooltip]').dataset.tooltip)[0]

        mount()
        editMode([AT_ROOT.id])
        expect(toggleTip()).toBe('process.recipeList.selectAll.tooltip.select')

        mounted.pop()()
        mount()
        editMode(SHOWN_IDS)
        expect(toggleTip()).toBe('process.recipeList.selectAll.tooltip.deselect')
    })

    it('highlights the toggle only once everything shown is selected', () => {
        const highlighted = () => /_highlight_/.test(button('process.recipeList.selectAll.label').className)

        mount()
        editMode([AT_ROOT.id])
        expect(highlighted()).toBe(false)

        mounted.pop()()
        mount()
        editMode(SHOWN_IDS)
        expect(highlighted()).toBe(true)
    })

    it('selects a folder instead of opening it', () => {
        mount()

        editMode()
        act(() => container.querySelectorAll('[data-row]')[0].click())

        expect(selectedIds()).toEqual([KENYA.id])
        expect(select('process.folderId')).toBeNull()
    })

    it('Enter selects the row under the keyboard pointer instead of opening it', () => {
        mount()
        editMode()

        pressEnterOn('kenya_draft')
        pressEnterOn('Kenya')

        expect(selectedIds()).toEqual([AT_ROOT.id, KENYA.id])
        expect(select('process.folderId')).toBeNull()
    })

    it('Space selects the row under the keyboard pointer', () => {
        mount()
        editMode()

        pressSpaceOn('kenya_draft')
        pressSpaceOn('Kenya')

        expect(selectedIds()).toEqual([AT_ROOT.id, KENYA.id])
    })

    it('Space selects nothing outside selection mode', () => {
        mount()

        expect(recipeFastList().onSpace).toBeUndefined()
    })

    it('is open to folders when there are no recipes', () => {
        mount({recipes: []})

        editMode()

        expect(button('process.recipeList.selectAll.label')).toBeDefined()
    })

    it('hides the history buttons in selection mode', () => {
        mount()
        expect(document.querySelector('[data-icon="rotate-left"]')).not.toBeNull()

        editMode()

        expect(document.querySelector('[data-icon="rotate-left"]')).toBeNull()
    })

    it('Escape clears a search before it leaves selection mode', () => {
        mount({filterValue: 'kenya', filterValues: ['kenya']})
        editMode()

        press('Escape')

        expect(searchInput().value).toBe('')
        expect(inSelectionMode()).toBe(true)
    })

    it('Escape clears what was typed before the search runs, and keeps the selection', () => {
        vi.useFakeTimers()
        mount()
        editMode([AT_ROOT.id])
        act(() => searchInput().blur())
        press('k')

        press('Escape')

        expect(searchInput().value).toBe('')
        expect(inSelectionMode()).toBe(true)
        expect(selectedIds()).toEqual([AT_ROOT.id])
    })

    it('Escape leaves selection mode once the search it cleared is gone', () => {
        vi.useFakeTimers()
        mount({filterValue: 'kenya', filterValues: ['kenya']})
        editMode()
        press('Escape')
        act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))

        press('Escape')

        expect(inSelectionMode()).toBe(false)
    })

    it('Escape closes the Move popup, and keeps the search and the selection', () => {
        mount({filterValue: 'kenya', filterValues: ['kenya']})
        editMode([AT_ROOT.id])
        act(() => button('process.recipe.move.label').click())

        press('Escape')

        expect(document.querySelector(`.${selectionStyles.movePicker}`)).toBeNull()
        expect(searchInput().value).toBe('kenya')
        expect(selectedIds()).toEqual([AT_ROOT.id])
    })

    it('Escape leaves selection mode when there is no search', () => {
        mount()
        editMode()

        press('Escape')

        expect(inSelectionMode()).toBe(false)
    })

    it('opens the folder again once selection mode is off', () => {
        mount()

        act(() => container.querySelectorAll('[data-row]')[0].click())

        expect(select('process.folderId')).toBe(KENYA.id)
    })

    it('ends selection mode once the selection has been removed', () => {
        mount()

        editMode([AT_ROOT.id])
        act(() => button('process.recipe.remove.label').click())
        confirm()

        expect(removeItems).toHaveBeenCalledWith([recipeItem(AT_ROOT)])
        expect(button('process.recipe.remove.label')).toBeUndefined()
    })

    // A search reaches below the folder it finds, so all of it can be selected at once.
    it('select all with a folder and items below it lists only the folder', () => {
        mount({filterValue: '2024', filterValues: ['2024']})

        editMode([Y2024.id, MOSAICS.id, IN_2024.id])
        act(() => button('process.recipe.remove.label').click())

        expect(dialogRowIds()).toEqual([Y2024.id])
        expect(confirmedRowIds()).toEqual([Y2024.id])
    })

    // One removal, so a single undo puts all of it back.
    it('removes the folders and recipes of a selection together', () => {
        mount()

        editMode([MOZAMBIQUE.id, AT_ROOT.id])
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
        mount()

        editMode([AT_ROOT.id])
        act(() => button('process.recipeList.selectAll.label').click())

        expect(selectedIds().sort()).toEqual([...SHOWN_IDS].sort())
    })

    it('clears the selection when everything shown is selected', () => {
        mount()
        editMode(SHOWN_IDS)

        act(() => button('process.recipeList.selectAll.label').click())

        expect(selectedIds()).toEqual([])
    })
})

describe('drag and drop', () => {
    // Holding the pointer over the target leaves the rows of that render in listItems, and nothing else.
    const dragOver = (draggedId, target) => {
        const row = listItems.find(({dragValue}) => dragValue?.id === draggedId)
        hitTest = vi.spyOn(document, 'elementFromPoint').mockReturnValue(target)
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

    it('Left does nothing while a row is dragged', () => {
        mount({folderId: Y2024.id})
        dragOver(IN_2024.id, container)

        press('ArrowLeft')

        expect(select('process.folderId')).toBe(Y2024.id)
    })

    it('a character typed while a row is dragged leaves the search alone', () => {
        mount({folderId: Y2024.id})
        act(() => searchInput().blur())
        dragOver(IN_2024.id, container)

        press('m')

        expect(searchInput().value).toBe('')
    })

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

        openNewFolder()

        expect(takenNames()).toEqual(['empty', 'kenya_2024'])
    })

    it('takes a name as taken whatever the spaces around it', () => {
        mount({folders: [...folders, {id: 'spaced', name: ' Spaced ', parentId: null}]})

        openNewFolder()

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
        openNewFolder()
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
