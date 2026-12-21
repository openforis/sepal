import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {RecipeBrowser} from '~/app/home/body/process/recipeList/recipeBrowser'
import * as crudItem from '~/widget/crudItem'
import * as fastList from '~/widget/fastList'
import * as listItem from '~/widget/listItem'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {registerPanelRecipeTypes, stubPanelFunctions} from '../recipeSession/panelDependencies.test.fixtures'

stubMessages(key => key)
registerPanelRecipeTypes(() => ['MOSAIC', 'CCDC', 'TIME_SERIES'].map(id => ({id, labels: {name: id}})))
const fastLists = []
stubPanelFunctions(fastList, {
    FastList: props => {
        fastLists.push(props)
        const {items, itemKey, itemRenderer} = props
        return items.map(item => <div key={itemKey(item)}>{itemRenderer(item, false)}</div>)
    }
})
stubPanelFunctions(listItem, {
    ListItem: ({children, onClick}) => <div data-row onClick={onClick}>{children}</div>
})
stubPanelFunctions(crudItem, {
    CrudItem: ({description, metadata}) => <><div data-name>{description}</div><div data-type>{metadata}</div></>
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('RecipeBrowser', () => {
    it('opens at the folder it is given', () => {
        mount({folderId: KENYA.id})

        expect(rowNames()).toEqual(['Kenya_2024', 'kenya_draft'])
    })

    it('opens at Home when it is given no folder', () => {
        mount()

        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'loose_draft'])
    })

    it('opens the folder that was clicked', () => {
        mount()

        act(() => rowNamed('Kenya').click())

        expect(rowNames()).toEqual(['Kenya_2024', 'kenya_draft'])
    })

    it('names the type of each recipe beside it, and of no folder', () => {
        mount({folderId: KENYA.id})

        expect(rowTypes()).toEqual(['', 'MOSAIC'])
    })

    it('picks the recipe that was clicked', () => {
        const onSelect = vi.fn()
        mount({folderId: KENYA.id, onSelect})

        act(() => rowNamed('kenya_draft').click())

        expect(onSelect).toHaveBeenCalledWith(IN_KENYA.id)
    })

    it('finds a recipe below the open folder by its name, and names the folder holding it', () => {
        mount()

        search('nairobi')

        expect(rowNames()).toEqual(['Kenya/Kenya_2024/nairobi_mosaic'])
    })

    it('names the folder holding a folder it finds', () => {
        mount()

        search('2024')

        expect(rowNames()).toEqual(['Kenya/Kenya_2024', 'Kenya/Kenya_2024/nairobi_mosaic'])
    })

    it('searches a pasted path from Home, from inside another folder', () => {
        mount({folderId: MOZAMBIQUE.id})

        search('/Kenya/Kenya_2024/nairobi_mosaic')

        expect(rowNames()).toEqual(['Kenya/Kenya_2024/nairobi_mosaic'])
    })

    // As the recipe field hands it over when the folders failed to load.
    it('shows the recipes at Home when it knows no folder', () => {
        mount({folders: []})

        expect(rowNames()).toEqual(['loose_draft'])
    })

    it('can be left without picking anything', () => {
        const onCancel = vi.fn()
        mount({onCancel})

        act(() => cancelButton().click())

        expect(onCancel).toHaveBeenCalled()
    })
})

describe('Escape in RecipeBrowser', () => {
    it('clears what was typed in the search, and leaves the browser open', () => {
        const onCancel = vi.fn()
        mount({onCancel})
        search('nairobi')

        press('Escape')

        expect(searchBox().value).toBe('')
        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'loose_draft'])
        expect(onCancel).not.toHaveBeenCalled()
    })

    it('closes the browser when there is no search to clear', () => {
        const onCancel = vi.fn()
        mount({onCancel})

        press('Escape')

        expect(onCancel).toHaveBeenCalled()
    })

    it('closes the browser once the search it cleared is empty', () => {
        const onCancel = vi.fn()
        mount({onCancel})
        search('nairobi')
        press('Escape')

        press('Escape')

        expect(onCancel).toHaveBeenCalledTimes(1)
    })

    // Opening a folder clears the search by mounting the box again.
    it('clears a search typed in a folder it opened, and leaves the browser open', () => {
        const onCancel = vi.fn()
        mount({onCancel})
        act(() => rowNamed('Kenya').click())
        search('draft')

        press('Escape')

        expect(searchBox().value).toBe('')
        expect(onCancel).not.toHaveBeenCalled()
    })

    it('closes the browser from a folder it opened when there is no search to clear', () => {
        const onCancel = vi.fn()
        mount({onCancel})
        act(() => rowNamed('Kenya').click())

        press('Escape')

        expect(onCancel).toHaveBeenCalled()
    })
})

describe('arrow keys in the recipe browser', () => {
    it('Right opens the folder under the keyboard pointer', () => {
        mount()

        pressRightOn('Kenya')

        expect(rowNames()).toEqual(['Kenya_2024', 'kenya_draft'])
    })

    it('Right on a recipe row picks nothing', () => {
        const onSelect = vi.fn()
        mount({folderId: KENYA.id, onSelect})

        pressRightOn('kenya_draft')

        expect(onSelect).not.toHaveBeenCalled()
    })

    it('Left opens the parent folder', () => {
        mount({folderId: KENYA.id})

        press('ArrowLeft')

        expect(rowNames()).toEqual(['Kenya', 'Mozambique', 'loose_draft'])
    })

    it('Left asks the list to start on the folder it left', () => {
        mount({folderId: KENYA.id})

        press('ArrowLeft')

        const {items, startKeyboardAt} = fastLists.at(-1)
        expect(items.filter(startKeyboardAt).map(({id}) => id)).toEqual([KENYA.id])
    })

    it('Left does nothing while a search is open, wherever the focus is', () => {
        mount({folderId: KENYA.id})
        search('kenya')
        const searched = rowNames()

        press('ArrowLeft')

        expect(rowNames()).toEqual(searched)
    })

    it('Right does nothing while a search is open', () => {
        mount()
        search('2024')
        const searched = rowNames()

        pressRightOn('Kenya_2024')

        expect(rowNames()).toEqual(searched)
    })

    it('a character typed while no text field has focus goes into the search box', () => {
        mount()
        act(() => searchBox().blur())

        press('k')

        expect(searchBox().value).toBe('k')
        expect(document.activeElement).toBe(searchBox())
    })

    it('a search after Left starts with no pointer', () => {
        mount({folderId: KENYA.id})
        press('ArrowLeft')

        search('loose')

        expect(fastLists.at(-1).startKeyboardAt).toBeFalsy()
    })
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}
const Y2024 = {id: '2024', name: 'Kenya_2024', parentId: 'kenya'}
const folders = [KENYA, MOZAMBIQUE, Y2024]

const AT_ROOT = {id: 'r1', name: 'loose_draft', type: 'MOSAIC', folderId: null, updateTime: '2026-01-01'}
const IN_KENYA = {id: 'r2', name: 'kenya_draft', type: 'MOSAIC', folderId: 'kenya', updateTime: '2026-01-02'}
const IN_2024 = {id: 'r3', name: 'nairobi_mosaic', type: 'MOSAIC', folderId: '2024', updateTime: '2026-01-03'}
const recipes = [AT_ROOT, IN_KENYA, IN_2024]

let mounted
let container

// The search box asks the store how wide the window is.
const mount = props => {
    const root = guiRoot()
    container = root.container
    root.render(<RecipeBrowser folders={folders} recipes={recipes} onSelect={() => {}} onCancel={() => {}} {...props}/>)
    mounted.push(root.dispose)
}

const rowNames = () => [...container.querySelectorAll('[data-name]')].map(row => row.textContent)

const rowTypes = () => [...container.querySelectorAll('[data-type]')].map(row => row.textContent)

const rowNamed = name => [...container.querySelectorAll('[data-row]')]
    .find(row => row.querySelector('[data-name]').textContent === name)

const searchBox = () => container.querySelector('input')

// Types into the search box and waits out its debounce, as a user pausing after typing does.
const search = value => {
    act(() => {
        const input = searchBox()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new Event('input', {bubbles: true}))
    })
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))
}

const SEARCH_DEBOUNCE_MS = 250

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

// The list calls onRight with the row its keyboard pointer is on.
const pressRightOn = name => {
    const {items, onRight} = fastLists.at(-1)
    act(() => onRight(items.find(item => (item.folder ?? item.recipe).name === name)))
}

const cancelButton = () => [...container.querySelectorAll('button')].find(({textContent}) => textContent === 'button.cancel')

beforeEach(() => {
    mounted = []
    fastLists.length = 0
    vi.useFakeTimers()
})

afterEach(() => {
    mounted.reverse().forEach(unmount => unmount())
    vi.useRealTimers()
})
