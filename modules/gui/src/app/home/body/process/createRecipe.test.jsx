import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const {actions} = vi.hoisted(() => ({actions: []}))

vi.mock('~/connect', () => ({connect: () => Component => Component}))
vi.mock('~/store', () => ({select: () => undefined}))
vi.mock('~/translate', () => ({msg: key => key}))
vi.mock('~/action-builder', () => ({
    actionBuilder: type => {
        const action = {type, set: {}}
        const builder = {
            set: (path, value) => {
                action.set[path] = value
                return builder
            },
            del: () => builder,
            merge: () => builder,
            dispatch: () => actions.push(action)
        }
        return builder
    }
}))
vi.mock('./recipeTypeRegistry', () => ({getRecipeType: () => null}))
vi.mock('~/widget/button', () => ({
    Button: ({label, icon, keybinding, onClick}) =>
        <button data-icon={icon} data-keybinding={keybinding} onClick={onClick}>{label}</button>
}))
vi.mock('~/widget/floatingBox', () => ({FloatingBox: ({children}) => children}))
vi.mock('~/widget/list', () => ({
    ScrollableList: ({options, onSelect}) =>
        <div data-options>
            {options.map(option => <button key={option.value} onClick={() => onSelect(option)}>{option.label}</button>)}
        </div>
}))

import {CreateRecipe} from './createRecipe'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('adding to the recipe list', () => {
    it('shows the recipe types when the button is clicked', () => {
        mount()

        act(() => addButton().click())

        expect(shownPanels()).toEqual(['SHOW_RECIPE_TYPES'])
    })

    it('keeps Ctrl+n for adding a recipe', () => {
        mount()

        expect(addButton().dataset.keybinding).toEqual('Ctrl+n')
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

        expect(shownPanels()).toEqual(['SHOW_RECIPE_TYPES'])
    })

    it('asks for a folder, and leaves the recipe types closed, when the folder is chosen', () => {
        const onCreateFolder = vi.fn()
        mount({onCreateFolder})
        act(() => chevron().click())

        act(() => option('process.folder.add').click())

        expect(onCreateFolder).toHaveBeenCalledTimes(1)
        expect(shownPanels()).toEqual([])
    })
})

let container, root

beforeEach(() => {
    actions.length = 0
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
})

const mount = ({onCreateFolder = vi.fn()} = {}) =>
    act(() => root.render(<CreateRecipe recipeId='tab-1' recipeTypes={[]} onCreateFolder={onCreateFolder}/>))

const buttons = () => [...container.querySelectorAll('button')]

const addButton = () => buttons().find(({textContent}) => textContent === 'process.recipe.newRecipe.label')

const chevron = () => buttons().find(({dataset}) => dataset.icon === 'chevron-down')

const optionButtons = () => [...container.querySelectorAll('[data-options] button')]

const optionLabels = () => optionButtons().map(({textContent}) => textContent)

const option = label => optionButtons().find(({textContent}) => textContent === label)

const shownPanels = () => actions.map(({set}) => set['ui.createRecipe']).filter(Boolean)
