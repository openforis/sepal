import {act} from 'react'
import {expect} from 'vitest'

import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import {PanelWizard} from '~/widget/panelWizard'

import {Recipe, recipeActivationPath} from '../recipeContext'

const ROOT_ACTIVATION_ID = 'root'

export const PanelRecipe = ({id, activationId = ROOT_ACTIVATION_ID, children}) => (
    <ActivationContext id={activationId}>
        <Recipe id={id}>
            <PanelWizard initialized panels={[]}>{children}</PanelWizard>
        </Recipe>
    </ActivationContext>
)

export const openPanel = (recipeId, panelId, props, activationId = ROOT_ACTIVATION_ID) => act(async () => {
    const path = recipeActivationPath(['activation', 'contexts', activationId], recipeId)
    expect(activateIn(path, panelId, props)).toBe(true)
})
