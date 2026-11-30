import {act} from 'react'
import {expect} from 'vitest'

import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import {PanelWizard} from '~/widget/panelWizard'

import {Recipe, recipeActivationPath} from '../recipeContext'

const ROOT_ACTIVATION_ID = 'root'

export const PanelRecipe = ({id, children}) => (
    <ActivationContext id={ROOT_ACTIVATION_ID}>
        <Recipe id={id}>
            <PanelWizard initialized panels={[]}>{children}</PanelWizard>
        </Recipe>
    </ActivationContext>
)

export const openPanel = (recipeId, panelId, props) => act(async () => {
    const path = recipeActivationPath(['activation', 'contexts', ROOT_ACTIVATION_ID], recipeId)
    expect(activateIn(path, panelId, props)).toBe(true)
})
