import _ from 'lodash'
import {act, createElement} from 'react'
import {Observable, of} from 'rxjs'
import {beforeEach, describe, expect, it} from 'vitest'

import {bandPresentation, mapProducts} from '~/app/home/body/process/recipe/landTrendr/bands'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {canPreview, createRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {recipeRendererFor} from '~/app/home/body/process/recipeImageLayers'
import * as comboModule from '~/widget/combo'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {layerFormMount, settled, stubLayerFormShell} from '../map/recipeLayerForm.test.fixtures'

// The LandTrendr layer form in a map area, as the layer renders it, over the real read of the product its config names.
// The area merges each write into the layer config, as the map does, and the form is rendered with it until it writes
// nothing more.

stubPanelApi(() => ({recipe: {save$: () => new Observable(), load$: () => new Observable(), loadAll$: () => of([])}}))
stubMessages(key => [key].flat().join('.'))
const shell = stubLayerFormShell()
const mount = layerFormMount()
const Combo = comboModule.Combo
const combos = {}
beforeEach(() => Object.keys(combos).forEach(key => delete combos[key]))
stubPanelFunctions(comboModule, {Combo: props => {
    combos[props.label] = props
    return createElement(Combo, props)
}})

describe('the year an annual mosaic layer selects', () => {
    it('follows the end year down past it, in the picker and the preview', async () => {
        const shown = await area({visualizationType: 'mosaics', year: 2025}, landTrendr({endYear: 2025}))

        await shown.showRecipe(landTrendr({endYear: 2024}))

        expect(shown.yearControl().value).toBe(2024)
        expect(shown.yearControl().options.map(({value}) => value)).toEqual(_.range(2014, 2025))
        expect(shown.previewArgs()).toEqual({visualizationType: 'mosaics', year: 2024})
        expect(shown.read().description.output.product.parameters).toEqual({year: 2024})
    })

    it('follows the start year up past it', async () => {
        const shown = await area({visualizationType: 'mosaics', year: 2015})

        await shown.showRecipe(landTrendr({startYear: 2017}))

        expect(shown.yearControl().value).toBe(2017)
        expect(shown.previewArgs()).toEqual({visualizationType: 'mosaics', year: 2017})
    })

    it('is brought into the fitted period while the layer shows the changes', async () => {
        const shown = await area({visualizationType: 'changes', year: 2025}, landTrendr({endYear: 2025}))

        await shown.showRecipe(landTrendr({endYear: 2024}))

        expect(shown.layerConfig().year).toBe(2024)
    })

    it('stays as selected while it remains in the fitted period, writing nothing', async () => {
        const shown = await area({visualizationType: 'mosaics', year: 2020}, landTrendr({endYear: 2025}))
        shown.writes.length = 0

        await shown.showRecipe(landTrendr({endYear: 2024}))

        expect(shown.layerConfig().year).toBe(2020)
        expect(shown.writes).toEqual([])
    })

    it.each([
        ['none', undefined, 2021],
        ['null', null, 2021],
        ['one after the fitted period', 2030, 2021],
        ['one before it', 2010, 2014]
    ])('of a restored layer that stored %s is brought into the fitted period when shown, and never written back', async (_case, year, selected) => {
        const shown = await area({visualizationType: 'mosaics', year})

        expect(shown.writes[0]).toEqual({year: selected})
        expect(_.uniq(shown.writes.filter(changes => 'year' in changes).map(({year}) => year))).toEqual([selected])
        expect(shown.yearControl().value).toBe(selected)
        expect(shown.layerConfig().visParams.bands).toEqual(['red', 'green', 'blue'])
    })

    it('is written once when reconciled, keeping the style, and not again however often the layer re-renders', async () => {
        const shown = await area({visualizationType: 'mosaics', year: 2025}, landTrendr({endYear: 2025}))
        const style = shown.layerConfig().visParams
        shown.writes.length = 0

        await shown.showRecipe(landTrendr({endYear: 2024}))
        await shown.rerender()
        await shown.rerender()

        expect(shown.writes).toEqual([{year: 2024}])
        expect(shown.layerConfig().visParams).toEqual(style)
        expect(style.bands).toEqual(['red', 'green', 'blue'])
    })
})

// The map mounts the layer it is handed before the form can write anything, so a layer for a year about to be replaced
// would already be requested.
describe('the layer an annual mosaic area is handed', () => {
    it('is withheld from the first render of a restored layer whose year is outside the fitted period', async () => {
        await area({visualizationType: 'mosaics', year: 2030})

        expect(shell.handed[0]).toBe(null)
        expect(requestedYears(shell.handed)).toEqual([2021])
    })

    it('is withheld while a shortened period is reconciled, then handed over for the reconciled year', async () => {
        const shown = await area({visualizationType: 'mosaics', year: 2025}, landTrendr({endYear: 2025}))
        shell.handed.length = 0

        await shown.showRecipe(landTrendr({endYear: 2024}))

        expect(shell.handed[0]).toBe(null)
        expect(requestedYears(shell.handed)).toEqual([2024])
    })
})

describe('a stored year that is not a year', () => {
    it('is left in the picker to replace, with no styles and no preview, and they return once a year is chosen', async () => {
        const shown = await area({visualizationType: 'mosaics', year: '2020'})
        expect(shown.writes).toEqual([])
        expect(shown.yearControl().value).toBe('2020')
        expect(shown.presets()).toEqual([])
        expect(canPreview(shown.read())).toBe(false)

        await shown.choose(2019)

        expect(shown.layerConfig()).toMatchObject({year: 2019, visParams: {bands: ['red', 'green', 'blue']}})
        expect(shown.presets()).not.toEqual([])
        expect(canPreview(shown.read())).toBe(true)
    })
})

const landTrendr = ({startYear = 2014, endYear = 2021} = {}) => ({
    id: 'landtrendr-1',
    type: 'LANDTRENDR',
    ui: {initialized: true},
    model: {
        aoi: {type: 'POLYGON', path: [[-60.1, -3.1], [-60, -3.1], [-60, -3], [-60.1, -3.1]]},
        dates: {startYear, endYear},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'},
        options: {corrections: ['SR']},
        landTrendrOptions: {}
    }
})

// The years the layers an area was handed would request, in order.
const requestedYears = layers =>
    _.uniq(layers.filter(Boolean).map(({previewRequest}) => previewRequest.year))

const output = createRecipeOutput(() => ({bandPresentation, mapProducts}))

const read = (recipe, layerConfig) => output.read({
    recipe,
    product: output.layer(recipe, layerConfig).product,
    graph: buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}}),
    heldFor: () => null
})

// What the surrounding layer builds for this config: a preview of the product it names.
const layerFor = (recipe, layerConfig) => ({previewRequest: output.layer(recipe, layerConfig).previewArgs})

async function area(layerConfig, recipe = landTrendr()) {
    const mounted = await mount({Form: recipeRendererFor('LANDTRENDR'), recipe, layerConfig, read, layerFor})
    return {
        writes: mounted.writes,
        layerConfig: mounted.layerConfig,
        read: () => read(mounted.recipe(), mounted.layerConfig()),
        previewArgs: () => output.layer(mounted.recipe(), mounted.layerConfig()).previewArgs,
        yearControl: () => combos['process.landTrendr.imageLayerForm.year.label'],
        presets: () => shell.selector.presetOptions,
        showRecipe: mounted.edit,
        rerender: mounted.rerender,
        choose: async year => {
            await act(async () => combos['process.landTrendr.imageLayerForm.year.label'].onChange({value: year}))
            await settled()
        }
    }
}
