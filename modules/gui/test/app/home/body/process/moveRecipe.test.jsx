import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {MoveRecipe} from '~/app/home/body/process/moveRecipe'
import * as folderActions from '~/app/home/body/process/recipeList/folderActions'
import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import crudItemStyles from '~/widget/crudItem.module.css'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {stubPanelFunctions} from './recipeSession/panelDependencies.test.fixtures'

const moveItems = vi.fn()
stubMessages(key => key)
stubPanelFunctions(folderActions, {moveItems})

describe('MoveRecipe', () => {
    it('opens the picker at the folder the recipe is in', () => {
        show()

        expect(currentFolder()).toBe(Y2024.name)
    })

    // The folder it comes from is where the way back leads.
    it('moves the recipe from its folder to the one picked, and closes', () => {
        show()

        moveTo(KENYA.name)

        expect(moveItems).toHaveBeenCalledWith([{kind: 'recipe', id: RECIPE.id, folderId: Y2024.id}], KENYA.id)
        expect(moveHere()).toBeUndefined()
    })

    // The recipe list shows a recipe whose folder is gone at the root, so that is where it is moved from.
    it('opens at the root for a recipe whose folder is gone', () => {
        show({...RECIPE, folderId: 'gone'})

        expect(currentFolder()).toBe('process.recipeList.root')
    })

    it('moves a recipe whose folder is gone from the root', () => {
        show({...RECIPE, folderId: 'gone'})

        moveTo(KENYA.name)

        expect(moveItems).toHaveBeenCalledWith([{kind: 'recipe', id: RECIPE.id, folderId: null}], KENYA.id)
    })

    it('moves nothing when the folder picked is the one it is in', () => {
        show()

        act(() => moveHere().click())

        expect(moveItems).not.toHaveBeenCalled()
        expect(moveHere()).toBeUndefined()
    })
})

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const Y2024 = {id: '2024', name: '2024', parentId: 'kenya'}
const RECIPE = {id: 'r1', type: 'MOSAIC', folderId: Y2024.id}

let root

const show = (recipe = RECIPE) => {
    root = guiRoot({process: {folders: [KENYA, Y2024]}})
    root.render(
        <ActivationContext id='root'>
            <MoveRecipe/>
        </ActivationContext>
    )
    act(() => expect(activateIn(['activation', 'contexts', 'root'], 'moveRecipeDialog', {recipe})).toBe(true))
}

const currentFolder = () => {
    const current = document.querySelector('nav [aria-current="page"]')
    return current.getAttribute('aria-label') || current.textContent
}

const moveHere = () => [...document.querySelectorAll('button')]
    .find(({textContent}) => textContent === 'process.folder.selectHere')

const moveTo = name => {
    const target = [...document.querySelectorAll(`nav button, .${crudItemStyles.description}`)]
        .find(({textContent}) => textContent === name)
    act(() => target.click())
    act(() => moveHere().click())
}

beforeEach(() => moveItems.mockReset())
afterEach(() => root?.dispose())
