import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {RecipeTabTooltip} from '~/app/home/body/process/recipeLocation'
import * as clipboard from '~/clipboard'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {stubPanelFunctions} from './recipeSession/panelDependencies.test.fixtures'

stubMessages(key => key)
const copyToClipboard = vi.fn(() => Promise.resolve())
stubPanelFunctions(clipboard, {copyToClipboard})

describe('RecipeTabTooltip', () => {
    it('gives the folders holding the recipe, then its name', () => {
        show(<RecipeTabTooltip recipeId={RECIPE} name='Nairobi'/>)

        expect(container.textContent).toBe('/Kenya/2024/Nairobi')
    })

    it('starts the path of a recipe in no folder with the root alone', () => {
        show(<RecipeTabTooltip recipeId={RECIPE} name='Nairobi'/>, {folderId: null})

        expect(container.textContent).toBe('/Nairobi')
    })

    // As the recipe list shows it.
    it('starts the path of a recipe whose folder is gone with the root alone', () => {
        show(<RecipeTabTooltip recipeId={RECIPE} name='Nairobi'/>, {folderId: 'gone'})

        expect(container.textContent).toBe('/Nairobi')
    })

    it('follows the recipe when it moves', () => {
        show(<RecipeTabTooltip recipeId={RECIPE} name='Nairobi'/>)

        moveTo(KENYA.id)

        expect(container.textContent).toBe('/Kenya/Nairobi')
    })

    it('offers to copy that path, without the spaces around the slashes', () => {
        show(<RecipeTabTooltip recipeId={RECIPE} name='Nairobi'/>)

        act(() => container.querySelector('button').click())

        expect(copyToClipboard.mock.calls[0][0]).toBe('/Kenya/2024/Nairobi')
    })
})

const RECIPE = 'r1'
const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const Y2024 = {id: '2024', name: '2024', parentId: 'kenya'}

let root
let container
let unmount

const stateWith = ({folderId = Y2024.id} = {}) => ({
    dimensions: {width: 1024, height: 768},
    process: {
        folders: [KENYA, Y2024],
        loadedRecipes: {[RECIPE]: {id: RECIPE, type: 'MOSAIC', folderId}}
    }
})

const show = (element, state) => {
    root = guiRoot(stateWith(state))
    container = root.container
    root.render(element)
    unmount = root.dispose
}

const moveTo = folderId => act(() => root.store.dispatch({type: 'MOVE', reduce: () => stateWith({folderId})}))

beforeEach(() => {
    unmount = null
    copyToClipboard.mockClear()
})

afterEach(() => unmount?.())
