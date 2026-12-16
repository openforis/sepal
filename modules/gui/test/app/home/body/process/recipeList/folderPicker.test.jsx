import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {FolderPicker} from '~/app/home/body/process/recipeList/folderPicker'
import * as crudItem from '~/widget/crudItem'
import * as fastList from '~/widget/fastList'
import * as listItem from '~/widget/listItem'
import * as tooltips from '~/widget/tooltip'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {stubPanelFunctions} from '../recipeSession/panelDependencies.test.fixtures'

stubMessages(key => key)
// The real tooltip reads the store and opens in a portal; a passthrough keeps what it is for.
stubPanelFunctions(tooltips, {Tooltip: ({children}) => children})
const fastLists = []
stubPanelFunctions(listItem, {
    ListItem: ({children, onClick}) => <div data-row onClick={onClick}>{children}</div>
})
stubPanelFunctions(crudItem, {
    CrudItem: ({description, descriptionTooltip}) => <span data-tooltip={descriptionTooltip}>{description}</span>
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('FolderPicker', () => {
    stubPanelFunctions(fastList, {
        FastList: props => {
            fastLists.push(props)
            const {items, itemKey, itemRenderer} = props
            return items.map(item => <div key={itemKey(item)}>{itemRenderer(item, false)}</div>)
        }
    })

    it('lists the root folders first', () => {
        mount({folders, onSelect: () => {}})

        expect(names()).toEqual(['A', 'B'])
    })

    it('opens at the root, which it names as the breadcrumb does', () => {
        mount({folders, onSelect: () => {}})

        expect(currentFolder()).toBe('process.recipeList.root')
        expect(pathLinks()).toEqual([])
    })

    it('selects the root when nothing has been navigated into', () => {
        const onSelect = vi.fn()
        mount({folders, onSelect})

        clickSelectHere()

        expect(onSelect).toHaveBeenCalledWith(null)
    })

    it('opens at the folder it is given', () => {
        mount({folders, folderId: A.id, onSelect: () => {}})

        expect(currentFolder()).toBe('A')
        expect(names()).toEqual(['C'])
    })

    it('names the folder it is in', () => {
        mount({folders, onSelect: () => {}})

        clickOption('A')

        expect(currentFolder()).toBe('A')
    })

    it('offers the whole name of a folder, which a row may be too narrow to show', () => {
        mount({folders, onSelect: () => {}})

        const tooltips = [...container.querySelectorAll('[data-tooltip]')].map(el => el.dataset.tooltip)

        expect(tooltips).toEqual(['A', 'B'])
    })

    it('says so when the folder it is in holds no folders', () => {
        mount({folders, folderId: C.id, onSelect: () => {}})

        expect(names()).toEqual([])
        expect(container.textContent).toContain('process.folder.none')
    })

    it('goes back up the path it has walked', () => {
        mount({folders, onSelect: () => {}})
        clickOption('A')

        clickPathLink('process.recipeList.root')

        expect(names()).toEqual(['A', 'B'])
    })

    it('tells where it has gone, as it goes', () => {
        const onNavigate = vi.fn()
        mount({folders, onNavigate})

        clickOption('A')
        clickPathLink('process.recipeList.root')

        expect(onNavigate.mock.calls).toEqual([['a'], [null]])
    })

    it('holds back the selection of a folder it may not pick, and offers it again elsewhere', () => {
        mount({folders, folderId: A.id, canSelect: folderId => folderId !== A.id, onSelect: () => {}})
        expect(selectHereButton().disabled).toBe(true)

        clickOption('C')

        expect(selectHereButton().disabled).toBe(false)
    })

    // A dialog around the picker may carry the action in its own buttons.
    it('offers no button of its own without a selection to hand over', () => {
        mount({folders, onNavigate: () => {}})

        expect(selectHereButton()).toBeUndefined()
    })

    it('selects the folder that was navigated into', () => {
        const onSelect = vi.fn()
        mount({folders, onSelect})

        clickOption('A')
        clickSelectHere()

        expect(onSelect).toHaveBeenCalledWith('a')
    })

    it('Enter selects the open folder', () => {
        const onSelect = vi.fn()
        mount({folders, folderId: A.id, onSelect})

        press('Enter')

        expect(onSelect).toHaveBeenCalledWith('a')
    })

    it('Enter selects nothing where the picker may not pick', () => {
        const onSelect = vi.fn()
        mount({folders, folderId: A.id, canSelect: () => false, onSelect})

        press('Enter')

        expect(onSelect).not.toHaveBeenCalled()
    })

    it('Right opens the folder under the keyboard pointer', () => {
        mount({folders, onSelect: () => {}})

        pressRightOn('A')

        expect(currentFolder()).toBe('A')
        expect(names()).toEqual(['C'])
    })

    it('Left opens the parent folder', () => {
        mount({folders, folderId: C.id, onSelect: () => {}})

        press('ArrowLeft')

        expect(currentFolder()).toBe('A')
        expect(names()).toEqual(['C'])
    })

    it('Left asks the list to start on the folder it left', () => {
        mount({folders, folderId: C.id, onSelect: () => {}})

        press('ArrowLeft')

        const {items, startKeyboardAt} = fastLists.at(-1)
        expect(items.filter(startKeyboardAt)).toEqual([C])
    })

    it('tells where Left has gone', () => {
        const onNavigate = vi.fn()
        mount({folders, folderId: C.id, onNavigate})

        press('ArrowLeft')

        expect(onNavigate).toHaveBeenCalledWith('a')
    })

    it('Left stays at the root', () => {
        const onNavigate = vi.fn()
        mount({folders, onNavigate})

        press('ArrowLeft')

        expect(currentFolder()).toBe('process.recipeList.root')
        expect(onNavigate).not.toHaveBeenCalled()
    })
})

// The real list, which binds Enter only while a row has its keyboard pointer.
describe('FolderPicker with its list', () => {
    let layout

    beforeEach(() => {
        layout = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
            const index = this.getAttribute('data-fast-list-index')
            return index === null
                ? {top: 0, height: this.querySelectorAll('[data-row]').length * ROW_HEIGHT}
                : {top: Number(index) * ROW_HEIGHT, bottom: (Number(index) + 1) * ROW_HEIGHT}
        })
    })

    afterEach(() => layout.mockRestore())

    it('Enter opens the folder under the keyboard pointer instead of selecting the open one', () => {
        const onSelect = vi.fn()
        mount({folders, onSelect})
        press('ArrowDown')

        press('Enter')

        expect(currentFolder()).toBe('A')
        expect(onSelect).not.toHaveBeenCalled()
    })

    it('Up from the first folder takes the pointer away, so Enter selects the open one', () => {
        const onSelect = vi.fn()
        mount({folders, folderId: C.id, onSelect})
        press('ArrowLeft')

        press('ArrowUp')
        press('Enter')

        expect(onSelect).toHaveBeenCalledWith(A.id)
    })
})

const A = {id: 'a', name: 'A', parentId: null}
const B = {id: 'b', name: 'B', parentId: null}
const C = {id: 'c', name: 'C', parentId: 'a'}
const folders = [A, B, C]

const ROW_HEIGHT = 20

let mounted
let container

const mount = props => {
    const root = guiRoot()
    container = root.container
    root.render(<FolderPicker {...props}/>)
    mounted.push(root.dispose)
}

const options = () => [...container.querySelectorAll('[data-row]')]

const names = () => options().map(el => el.textContent)

const clickOption = name => act(() => options().find(el => el.textContent === name).click())

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

// The list calls onRight with the row its keyboard pointer is on.
const pressRightOn = name => {
    const {items, onRight} = fastLists.at(-1)
    act(() => onRight(items.find(folder => folder.name === name)))
}

// The root has only an icon, so it is known by the name a screen reader is given.
const nameOf = element => element.getAttribute('aria-label') || element.textContent

const currentFolder = () => nameOf(container.querySelector('nav [aria-current="page"]'))

const pathLinks = () => [...container.querySelectorAll('nav button')].map(nameOf)

const clickPathLink = name => act(() => [...container.querySelectorAll('nav button')].find(el => nameOf(el) === name).click())

const selectHereButton = () => [...container.querySelectorAll('button')]
    .find(el => el.textContent === 'process.folder.selectHere')

const clickSelectHere = () => act(() => selectHereButton().click())

beforeEach(() => {
    mounted = []
    fastLists.length = 0
})

afterEach(() => {
    mounted.reverse().forEach(unmount => unmount())
})
