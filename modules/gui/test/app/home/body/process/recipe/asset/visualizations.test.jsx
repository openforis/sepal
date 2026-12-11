import _ from 'lodash'
import {Observable, of} from 'rxjs'
import {beforeEach, describe, expect, it} from 'vitest'

import {AssetImageLayer} from '~/app/home/body/process/recipe/asset/assetImageLayer'
import {getPreSetVisualizations} from '~/app/home/body/process/recipe/asset/visualizations'
import {reconciledSelection} from '~/app/home/body/process/recipe/outputs/visualizationMatching'
import * as comboModule from '~/widget/combo'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {layerFormMount, stubLayerFormShell} from '../map/recipeLayerForm.test.fixtures'

// Which preset the visualization picker shows for an Asset recipe layer, over the recipe's own options. The picker
// resolves a selection by preset id, as for a direct asset layer, and by bands for a preset saved without one. The
// layer form is mounted over a real store, recipe context and Combo; the Combo's own props tell which option it shows.

stubPanelApi(() => ({recipe: {save$: () => new Observable(), load$: () => new Observable(), loadAll$: () => of([])}}))
stubMessages(key => key)
stubLayerFormShell()
const combo = {props: null}
const Combo = comboModule.Combo
stubPanelFunctions(comboModule, {Combo: props => {
    combo.props = props
    return <Combo {...props}/>
}})
const mount = layerFormMount()

beforeEach(() => {
    combo.props = null
})

const GREYS = {id: 'greys', type: 'continuous', bands: ['elevation'], min: [0], max: [1000], palette: ['#000000', '#ffffff']}
const TERRAIN = {id: 'terrain', type: 'continuous', bands: ['elevation'], min: [0], max: [4000], palette: ['#00a000', '#ffffff']}

describe('the preset an Asset recipe layer shows', () => {
    it('is the one chosen automatically', async () => {
        const recipe = assetRecipe([GREYS, TERRAIN])
        const selected = reconciledSelection({visualizations: getPreSetVisualizations(recipe), visParams: undefined})

        await mountLayerForm(recipe, selected)

        expect(shownPreset()).toEqual(GREYS)
    })

    it('is the one chosen, though another preset draws the same bands', async () => {
        await mountLayerForm(assetRecipe([GREYS, TERRAIN]), TERRAIN)

        expect(shownPreset()).toEqual(TERRAIN)
    })

    it('is found by its bands when it was saved without an id', async () => {
        const preset = _.omit(GREYS, 'id')

        await mountLayerForm(assetRecipe([preset]), preset)

        expect(shownPreset()).toEqual(preset)
    })
})

const assetRecipe = visualizations => ({
    id: 'asset-recipe',
    type: 'ASSET',
    ui: {initialized: true},
    model: {assetDetails: {assetId: 'users/x/dem', visualizations}}
})

const read = () => ({availableBands: {elevation: {dataType: {arrayDimensions: 0}}}})

const mountLayerForm = (recipe, visParams) =>
    mount({Form: AssetImageLayer, recipe, layerConfig: {visParams}, read})

// The preset whose option the Combo displays, or undefined when it displays none.
const shownPreset = () => {
    const {value, options} = combo.props
    return value === undefined
        ? undefined
        : options.flatMap(group => group.options).find(option => option.value === value)?.visParams
}
