import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {CreateRecipe} from '~/app/home/body/process/createRecipe'
import {select} from '~/store'
import {stubFastListLayout} from '~test/fastListLayout.test.fixtures'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

describe('adding to the recipe list', () => {
    it('shows the recipe types when the button is clicked', () => {
        mount()

        act(() => addButton().click())

        expect(shownPanel()).toBe('SHOW_RECIPE_TYPES')
    })

    it('keeps Ctrl+n for adding a recipe', () => {
        mount()

        act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'n', ctrlKey: true, bubbles: true})))

        expect(shownPanel()).toBe('SHOW_RECIPE_TYPES')
        expect(optionLabels()).toEqual([])
    })

    it('offers a recipe and a folder', () => {
        mount()

        act(() => chevron().click())

        expect(optionLabels()).toEqual(['process.recipe.newRecipe.label', 'process.folder.add'])
    })

    it('shows the recipe types when the recipe is chosen', () => {
        mount()
        act(() => chevron().click())

        act(() => option('process.recipe.newRecipe.label').click())

        expect(shownPanel()).toBe('SHOW_RECIPE_TYPES')
    })

    it('asks for a folder, and leaves the recipe types closed, when the folder is chosen', () => {
        const onCreateFolder = vi.fn()
        mount({onCreateFolder})
        act(() => chevron().click())

        act(() => option('process.folder.add').click())

        expect(onCreateFolder).toHaveBeenCalledTimes(1)
        expect(shownPanel()).toBeUndefined()
    })
})

describe('the search box of New recipe', () => {
    stubFastListLayout()

    it('takes a character typed while no text field has focus', () => {
        mount({recipeTypes: RECIPE_TYPES})
        act(() => addButton().click())
        act(() => searchInput().blur())

        press('m')

        expect(searchInput().value).toBe('m')
        expect(document.activeElement).toBe(searchInput())
    })
})

describe('Escape in New recipe', () => {
    beforeEach(() => vi.useFakeTimers())

    afterEach(() => vi.useRealTimers())

    it('clears a search, leaving New recipe open', () => {
        mount()
        act(() => addButton().click())
        typeSearch('mosaic')

        press('Escape')

        expect(searchInput().value).toBe('')
        expect(shownPanel()).toBe('SHOW_RECIPE_TYPES')
    })

    it('closes New recipe when there is no search to clear', () => {
        mount()
        act(() => addButton().click())

        press('Escape')

        expect(shownPanel()).toBeUndefined()
    })

    it('closes New recipe once the search it cleared is gone', () => {
        mount()
        act(() => addButton().click())
        typeSearch('mosaic')
        press('Escape')
        act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))

        press('Escape')

        expect(shownPanel()).toBeUndefined()
    })
})

const RECIPE_TYPES = [
    {id: 'MOSAIC', labels: {name: 'Optical mosaic', creationDescription: 'Mosaic', tabPlaceholder: 'Mosaic'}, tags: []},
    {id: 'CCDC', labels: {name: 'CCDC', creationDescription: 'Change', tabPlaceholder: 'CCDC'}, tags: []}
]

let root

afterEach(() => root?.dispose())

const mount = ({recipeTypes = [], onCreateFolder = vi.fn()} = {}) => {
    root = guiRoot()
    root.render(<CreateRecipe recipeId='tab-1' recipeTypes={recipeTypes} onCreateFolder={onCreateFolder}/>)
}

const searchInput = () => document.querySelector('input[placeholder="process.recipe.newRecipe.search.placeholder"]')

const press = key => act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

// Types into the search box and waits out its debounce, as a user pausing after typing does.
const typeSearch = value => {
    act(() => {
        const input = searchInput()
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new Event('input', {bubbles: true}))
    })
    act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))
}

// New recipe searches as soon as the box changes, on the next tick.
const SEARCH_DEBOUNCE_MS = 1

const addButton = () => [...root.container.querySelectorAll('button')]
    .find(({textContent}) => textContent === 'process.recipe.newRecipe.label')

const chevron = () => root.container.querySelector('[data-icon="chevron-down"]').closest('button')

const optionButtons = () => [...document.querySelectorAll('[data-hook="option"]')]

const optionLabels = () => optionButtons().map(({textContent}) => textContent)

const option = label => optionButtons().find(({textContent}) => textContent === label)

const shownPanel = () => select('ui.createRecipe')
