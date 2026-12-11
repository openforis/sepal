import {Observable, of} from 'rxjs'
import {describe, expect, it} from 'vitest'

import baytsAlerts from '~/app/home/body/process/recipe/baytsAlerts/baytsAlerts'
import changeAlerts from '~/app/home/body/process/recipe/changeAlerts/changeAlerts'
import landTrendr from '~/app/home/body/process/recipe/landTrendr/landTrendr'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {layerProduct, readRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {recipeRendererFor} from '~/app/home/body/process/recipeImageLayers'
import {registerPanelRecipeTypes, stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {describedByRuntime, observedSegmentsAsset, segmentsAssetMetadata} from '../changeAlerts/observedReference.test.fixtures'
import {layerFormMount, stubLayerFormShell} from './recipeLayerForm.test.fixtures'

// The layer forms that choose their own visualization - BAYTS Alerts, Change Alerts and LandTrendr - hold it to the
// rule every recipe layer does (visualizationMatching.js, visualizations.js), over the real read of the product their
// config names and the presets their picker offers. Each is the renderer the registry names, in a map area that merges
// each write into the layer config, as the map does. Only the selections written are asserted: how each form settles its
// own mode, filter and year is its own concern.

stubPanelApi(() => ({recipe: {save$: () => new Observable(), load$: () => new Observable(), loadAll$: () => of([])}}))
stubMessages(key => [key].flat().join('.'))
registerPanelRecipeTypes(() => [baytsAlerts(), changeAlerts(), landTrendr()])
stubLayerFormShell()
const mount = layerFormMount()

const DRAWN_AOI = {type: 'POLYGON', path: [[-60.1, -3.1], [-60, -3.1], [-60, -3], [-60.1, -3.1]]}

const FORMS = [
    {
        name: 'BAYTS Alerts',
        type: 'BAYTS_ALERTS',
        prefix: 'process.baytsAlerts',
        recipe: ({initialized = true, reference = {type: 'ASSET', id: 'users/x/bayts-historical'}} = {}) => ({
            id: 'bayts-1',
            type: 'BAYTS_ALERTS',
            ui: {initialized},
            model: {
                reference,
                date: {monitoringEnd: '2024-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months'},
                options: {orbits: ['ASCENDING', 'DESCENDING']},
                baytsAlertsOptions: {}
            }
        }),
        unresolved: {reference: {type: 'RECIPE', id: 'historical-1'}},
        layerConfig: {visualizationType: 'alerts', previouslyConfirmed: 'exclude', minConfidence: 'high'},
        ownBand: 'flag',
        transition: {to: 'first', first: ['VV', 'VH', 'ratio_VV_VH']}
    },
    {
        name: 'Change Alerts',
        type: 'CHANGE_ALERTS',
        prefix: 'process.changeAlerts',
        // A segments asset it has observed, as its evidence lifecycle publishes it; a recipe reference not yet resolved
        // has nothing observed.
        recipe: ({initialized = true, reference = {type: 'ASSET', id: 'users/x/segments'}} = {}) => ({
            id: 'change-alerts-1',
            type: 'CHANGE_ALERTS',
            ui: {
                initialized,
                ...(reference.type === 'ASSET' && {sourceEvidence: observedSegmentsAsset(reference, segmentsAssetMetadata({band: 'ndvi'}))})
            },
            model: {
                reference,
                date: {
                    monitoringEnd: '2024-01-01',
                    monitoringDuration: 2,
                    monitoringDurationUnit: 'months',
                    calibrationDuration: 3,
                    calibrationDurationUnit: 'months'
                },
                sources: {band: 'ndvi', dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_8']}},
                options: {corrections: ['SR']},
                changeAlertsOptions: {minConfidence: 5, numberOfObservations: 3, minNumberOfChanges: 3}
            }
        }),
        unresolved: {reference: {type: 'RECIPE', id: 'ccdc-1'}},
        layerConfig: {visualizationType: 'changes', mosaicType: 'latest'},
        ownBand: 'confidence',
        transition: {to: 'monitoring', first: ['red', 'green', 'blue']}
    },
    {
        name: 'LandTrendr',
        type: 'LANDTRENDR',
        prefix: 'process.landTrendr',
        recipe: ({initialized = true, aoi = DRAWN_AOI} = {}) => ({
            id: 'landtrendr-1',
            type: 'LANDTRENDR',
            ui: {initialized},
            model: {
                aoi,
                dates: {startYear: 2014, endYear: 2021},
                sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'},
                options: {corrections: ['SR']},
                landTrendrOptions: {}
            }
        }),
        unresolved: {aoi: {type: 'RECIPE', id: 'aoi-1'}},
        layerConfig: {visualizationType: 'changes'},
        ownBand: 'dur',
        transition: {to: 'mosaics', first: ['red', 'green', 'blue']}
    }
]

describe.each(FORMS)('the $name layer form', ({type, prefix, recipe, unresolved, layerConfig, ownBand, transition}) => {
    const OWN_STYLE = {id: 'own-style', bands: [ownBand], type: 'continuous', min: [0], max: [1]}

    describe('in another recipe\'s map', () => {
        it('selects a style the shown recipe owns first, as its picker offers it', async () => {
            const shown = await area(type, {recipe: withOwnStyles(recipe(), [OWN_STYLE]), layerConfig, inAnotherRecipe: true})

            expect(shown.selections()).toEqual([OWN_STYLE])
        })

        it('keeps that style selected however often the layer re-renders', async () => {
            const shown = await area(type, {
                recipe: withOwnStyles(recipe(), [OWN_STYLE]),
                layerConfig: {...layerConfig, visParams: OWN_STYLE},
                inAnotherRecipe: true
            })

            await shown.rerender()
            await shown.rerender()

            expect(shown.selections()).toEqual([])
        })
    })

    it('selects nothing before the recipe is set up', async () => {
        const shown = await area(type, {recipe: recipe({initialized: false}), layerConfig})

        await shown.rerender()

        expect(shown.selections()).toEqual([])
    })

    it('selects nothing while the dependencies are unresolved', async () => {
        const shown = await area(type, {recipe: recipe(unresolved), layerConfig})

        await shown.rerender()

        expect(shown.selections()).toEqual([])
    })

    it('selects the first style of the mode it switches to, once', async () => {
        const shown = await area(type, {recipe: recipe(), layerConfig})
        shown.writes.length = 0

        await shown.chooseMode(`${prefix}.imageLayerForm.visualizationType.${transition.to}.label`)
        await shown.rerender()

        expect(shown.selections().map(({bands}) => bands)).toEqual([transition.first])
    })
})

const withOwnStyles = (recipe, styles) => ({...recipe, layers: {userDefinedVisualizations: {'this-recipe': styles}}})

const read = (recipe, layerConfig) => readRecipeOutput({
    recipe,
    product: layerProduct(recipe, layerConfig),
    graph: buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}}),
    heldFor: key => key.kind === 'DESCRIBE' ? describedByRuntime([recipe]) : null
})

// A map area showing the recipe's layer - on the recipe's own map, or on another recipe's that shows it through a layer
// source of its own.
async function area(type, {recipe, layerConfig, inAnotherRecipe = false}) {
    // The form reads its dates and set-up from the map's own recipe, so the host is a recipe of the same kind.
    const host = inAnotherRecipe ? {...recipe, id: 'host-1', layers: undefined} : null
    const mounted = await mount({Form: recipeRendererFor(type), recipe, layerConfig, read, host})
    return {
        writes: mounted.writes,
        selections: () => mounted.writes.filter(changes => 'visParams' in changes).map(({visParams}) => visParams),
        rerender: mounted.rerender,
        chooseMode: mounted.choose
    }
}
