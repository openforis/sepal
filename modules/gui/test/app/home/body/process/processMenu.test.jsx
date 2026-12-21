import {act} from 'react'
import {afterEach, describe, expect, it} from 'vitest'

import {MoveRecipe} from '~/app/home/body/process/moveRecipe'
import {ProcessMenu} from '~/app/home/body/process/processMenu'
import {select} from '~/store'
import {ActivationContext} from '~/widget/activation/activationContext'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

describe('ProcessMenu', () => {
    it('offers to move a saved recipe to another folder', () => {
        show({recipes: [RECIPE]})

        act(() => item('process.menu.moveRecipe.label').click())

        expect(select('activation.contexts.root.activatables.moveRecipeDialog')).toMatchObject({
            active: true,
            activationProps: {recipe: RECIPE}
        })
    })

    // An unsaved recipe is not on the server to be moved; it is saved into the folder it was made in.
    it('does not offer to move a recipe that was never saved', () => {
        show({recipes: []})

        expect(item('process.menu.moveRecipe.label')).toBeUndefined()
    })
})

const RECIPE = {id: 'r1', type: 'MOSAIC', folderId: 'kenya', ui: {initialized: true}}

let root

const show = ({recipes}) => {
    root = guiRoot({process: {loadedRecipes: {[RECIPE.id]: RECIPE}, tabs: [{id: RECIPE.id}], recipes, folders: []}})
    root.render(
        <ActivationContext id='root'>
            <ProcessMenu recipeId={RECIPE.id}/>
            <MoveRecipe/>
        </ActivationContext>
    )
    act(() => root.container.querySelector('[data-icon="bars"]').closest('button').click())
}

const item = label => [...document.querySelectorAll('li')].find(({textContent}) => textContent === label)

afterEach(() => root?.dispose())
