import {act} from 'react'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {CreateRecipe} from '~/app/home/body/process/createRecipe'
import {select} from '~/store'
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

let root

afterEach(() => root?.dispose())

const mount = ({onCreateFolder = vi.fn()} = {}) => {
    root = guiRoot()
    root.render(<CreateRecipe recipeId='tab-1' recipeTypes={[]} onCreateFolder={onCreateFolder}/>)
}

const addButton = () => [...root.container.querySelectorAll('button')]
    .find(({textContent}) => textContent === 'process.recipe.newRecipe.label')

const chevron = () => root.container.querySelector('[data-icon="chevron-down"]').closest('button')

const optionButtons = () => [...document.querySelectorAll('[data-hook="option"]')]

const optionLabels = () => optionButtons().map(({textContent}) => textContent)

const option = label => optionButtons().find(({textContent}) => textContent === label)

const shownPanel = () => select('ui.createRecipe')
