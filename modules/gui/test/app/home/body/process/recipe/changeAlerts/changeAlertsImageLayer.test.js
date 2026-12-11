import {Observable, of} from 'rxjs'
import {describe, expect, it} from 'vitest'

import {bandPresentation, mapProducts} from '~/app/home/body/process/recipe/changeAlerts/bands'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import {canPreview, createRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {recipeRendererFor} from '~/app/home/body/process/recipeImageLayers'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {layerFormMount, stubLayerFormShell} from '../map/recipeLayerForm.test.fixtures'
import {describedByRuntime, observedSegmentsAsset, segmentsAssetMetadata} from './observedReference.test.fixtures'

// The Change Alerts layer form over a saved recipe whose mosaic cannot be built: dates or sources an initialized recipe
// can still hold. The form is the renderer the registry names, given the read of the product as the layer gives it, in a
// map area that merges its writes. What it offers is read from its own controls. Its reference asset has been observed
// and described, as the runtime does before anything is drawn (observedReference.test.fixtures.js), so what is refused
// here is the configuration alone.

stubPanelApi(() => ({recipe: {save$: () => new Observable(), load$: () => new Observable(), loadAll$: () => of([])}}))
stubMessages(key => [key].flat().join('.'))
const shell = stubLayerFormShell()
const mount = layerFormMount()

describe.each([
    ['dates that name no day', {date: {monitoringEnd: '2024-02-30'}}],
    ['a Planet source without a Planet collection', {sources: {dataSetType: 'PLANET', dataSets: {}, assets: ['users/x/daily']}}]
])('the Change Alerts layer form over %s', (_case, broken) => {
    const MOSAIC = {visualizationType: 'monitoring', mosaicType: 'latest'}

    it('offers no mosaic style and no preview, and still changes mode', async () => {
        const form = await layerForm({recipe: changeAlerts(broken), layerConfig: MOSAIC})

        expect(form.presets()).toEqual([])
        expect(form.selections()).toEqual([])
        expect(form.previewable()).toBe(false)

        await form.chooseMode('changes')

        expect(form.selections().map(({bands}) => bands)).toEqual([['confidence']])
        expect(form.previewable()).toBe(true)
    })

    it('selects the mosaic\'s first style, and can be previewed, once the recipe is corrected', async () => {
        const form = await layerForm({recipe: changeAlerts(broken), layerConfig: MOSAIC})

        await form.edit(changeAlerts())

        expect(form.selections().map(({bands}) => bands)).toEqual([['red', 'green', 'blue']])
        expect(form.presets()).not.toEqual([])
        expect(form.previewable()).toBe(true)
    })
})

// The change styles are drawn over the period's dates, so a period that cannot be computed offers none in either mode,
// rather than one whose range is unknown.
describe.each([
    ['a period reaching before year 0', {monitoringEnd: '0000-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months'}],
    ['a duration that is no number', {calibrationDuration: 'three'}],
    ['a unit it cannot count', {monitoringDurationUnit: 'fortnights'}]
])('the Change Alerts layer form over %s', (_case, date) => {
    const MOSAIC = {visualizationType: 'monitoring', mosaicType: 'latest'}

    it('offers no style and no preview in either mode, and switches between them', async () => {
        const form = await layerForm({recipe: changeAlerts({date}), layerConfig: MOSAIC})

        await form.chooseMode('changes')

        expect(form.presets()).toEqual([])
        expect(form.selections()).toEqual([])
        expect(form.previewable()).toBe(false)

        await form.chooseMode('calibration')

        expect(form.layerConfig().visualizationType).toBe('calibration')
        expect(form.presets()).toEqual([])
        expect(form.previewable()).toBe(false)
    })

    it('selects the first style of the mode it shows once the period is corrected, in either mode', async () => {
        const form = await layerForm({recipe: changeAlerts({date}), layerConfig: MOSAIC})
        await form.chooseMode('changes')

        await form.edit(changeAlerts())

        expect(form.selections().map(({bands}) => bands)).toEqual([['confidence']])
        expect(form.previewable()).toBe(true)

        await form.chooseMode('monitoring')

        expect(form.selections().map(({bands}) => bands)).toEqual([['red', 'green', 'blue']])
        expect(form.previewable()).toBe(true)
    })
})

const REFERENCE = {type: 'ASSET', id: 'users/x/segments'}

const changeAlerts = ({date = {}, sources = {}} = {}) => ({
    id: 'change-alerts-1',
    type: 'CHANGE_ALERTS',
    ui: {initialized: true, sourceEvidence: observedSegmentsAsset(REFERENCE, segmentsAssetMetadata({band: 'ndvi'}))},
    model: {
        reference: REFERENCE,
        date: {
            monitoringEnd: '2024-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months',
            calibrationDuration: 3, calibrationDurationUnit: 'months',
            ...date
        },
        sources: sources.dataSetType
            ? {band: 'ndvi', ...sources}
            : {band: 'ndvi', dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_8']}},
        options: {corrections: ['SR']},
        changeAlertsOptions: {minConfidence: 5, numberOfObservations: 3, minNumberOfChanges: 3}
    }
})

const output = createRecipeOutput(() => ({bandPresentation, mapProducts}))

const read = (recipe, layerConfig) => output.read({
    recipe,
    product: output.layer(recipe, layerConfig).product,
    graph: buildMapDependencyGraph({recipe, loadedRecipes: {[recipe.id]: recipe}}),
    heldFor: key => key.kind === 'DESCRIBE' ? describedByRuntime([recipe]) : null
})

const mode = name => `process.changeAlerts.imageLayerForm.visualizationType.${name}.label`

async function layerForm({recipe, layerConfig}) {
    const mounted = await mount({Form: recipeRendererFor('CHANGE_ALERTS'), recipe, layerConfig, read})
    const selections = () => mounted.writes.filter(changes => 'visParams' in changes).map(({visParams}) => visParams)
    return {
        presets: () => shell.selector.presetOptions,
        selections,
        layerConfig: mounted.layerConfig,
        previewable: () => canPreview(read(mounted.recipe(), mounted.layerConfig())) && Boolean(mounted.layerConfig().visParams),
        chooseMode: async name => {
            mounted.writes.length = 0
            await mounted.choose(mode(name))
        },
        edit: async recipe => {
            mounted.writes.length = 0
            await mounted.edit(recipe)
        }
    }
}
