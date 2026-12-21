import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {layerConfigChanges} from '~/app/home/body/process/recipe/landTrendr/bands'

import {
    BOUNDS, chooseLoadMenuOption, click, earthEngine, field, isOpen, mountVisParamsEditors, openEditor, showLayer, SOURCE,
    stubVisParamsEditorDependencies, unmountVisParamsEditors
} from './visParamsEditor.test.fixtures'

// The visualization editor over a layer showing a product. It works from the context its selector captured - the recipe,
// the band choices and the arguments naming the product - and every request it makes about the image carries that
// product, so its band choices, histogram and distinct values concern what the layer shows. It closes when its area stops
// showing that layer and product. The editor, form and activation are real; only Earth Engine and the map's bounds are not.

stubVisParamsEditorDependencies()

const AREA = 'main'
const BAND = 'map.visParams.form.band.band.label'
const COUNT = {type: 'continuous', bands: ['count'], min: [0], max: [10], inverted: [false], palette: ['#000000', '#ffffff'], userDefined: true}

const recipeShowing = (id, type, layerConfig) => ({
    id, type, revision: 1, model: {}, ui: {initialized: true},
    layers: {
        userDefinedVisualizations: {[SOURCE]: []},
        areas: {[AREA]: {imageLayer: {sourceId: SOURCE, layerConfig}}}
    }
})

const shown = layerConfig => ({sourceId: SOURCE, layerConfig})

describe('an editor opened on a layer showing a product', () => {
    beforeEach(() => mountVisParamsEditors({
        recipes: [recipeShowing('ccdc-1', 'CCDC', {visualizationType: 'COUNT', visParams: COUNT})],
        shown: {[AREA]: {recipeId: 'ccdc-1', bands: ['count']}}
    }))

    afterEach(unmountVisParamsEditors)

    it('offers the bands the layer’s answer holds, asking Earth Engine for none', async () => {
        await openEditor(AREA, {bands: ['count']})

        await click(field(AREA, BAND).querySelector('input'))

        expect(optionsOf(AREA, BAND)).toEqual(['count'])
    })

    it('asks for the histogram of the product the layer shows', async () => {
        await openEditor(AREA, {visParams: COUNT})

        expect(earthEngine.histograms.map(({args}) => args)).toEqual([
            {visualizationType: 'COUNT', recipe: expect.objectContaining({id: 'ccdc-1'}), aoi: undefined, band: 'count', mapBounds: BOUNDS}
        ])
    })

    it('asks for the distinct values of the product the layer shows', async () => {
        await openEditor(AREA, {visParams: {...COUNT, type: 'categorical', values: [1], labels: ['one'], palette: ['#000000']}})

        await chooseLoadMenuOption(AREA, 'map.legendBuilder.load.options.imageValues.label')

        expect(earthEngine.distinctValues.map(({args}) => args)).toEqual([
            {visualizationType: 'COUNT', recipe: expect.objectContaining({id: 'ccdc-1'}), band: 'count', aoi: undefined, mapBounds: BOUNDS}
        ])
    })
})

describe('an editor whose layer changes while it is open', () => {
    beforeEach(async () => {
        await mountVisParamsEditors({
            recipes: [recipeShowing('ccdc-1', 'CCDC', {visualizationType: 'COUNT', visParams: COUNT})],
            shown: {[AREA]: {recipeId: 'ccdc-1', bands: ['count']}}
        })
        await openEditor(AREA, {visParams: COUNT})
    })

    afterEach(unmountVisParamsEditors)

    it('stays open while its area shows the same layer and product, whatever the style', async () => {
        await showLayer(AREA, shown({visualizationType: 'COUNT', visParams: {...COUNT, palette: ['#000']}}))

        expect(isOpen(AREA)).toBe(true)
    })

    it('closes when its area shows another product', async () => {
        await showLayer(AREA, shown({visualizationType: 'SEGMENTS'}))

        expect(isOpen(AREA)).toBe(false)
    })

    it('closes when its area shows another layer', async () => {
        await showLayer(AREA, {sourceId: 'other-source', layerConfig: {visualizationType: 'COUNT'}})

        expect(isOpen(AREA)).toBe(false)
    })
})

// LandTrendr's annual mosaic names its year beside its mode, so the year is part of the product the editor concerns.
// Its layer form keeps that year within the recipe's fitted period, so shortening the period can change it under an
// open editor.
describe('an editor opened on a LandTrendr annual mosaic', () => {
    const ANNUAL_MOSAIC_2025 = {visualizationType: 'mosaics', year: 2025}
    const NIR = {...COUNT, bands: ['nir']}

    beforeEach(async () => {
        await mountVisParamsEditors({
            recipes: [recipeShowing('landtrendr-1', 'LANDTRENDR', {...ANNUAL_MOSAIC_2025, visParams: NIR})],
            shown: {[AREA]: {recipeId: 'landtrendr-1', bands: ['nir']}}
        })
        await openEditor(AREA, {visParams: NIR})
    })

    afterEach(unmountVisParamsEditors)

    it('stays open while its area restyles the same year', async () => {
        await showLayer(AREA, shown({...ANNUAL_MOSAIC_2025, visParams: {...NIR, palette: ['#000']}}))

        expect(isOpen(AREA)).toBe(true)
    })

    it('closes when the recipe\'s end year brings its layer to another year, and one opened then asks about that year', async () => {
        const reconciled = {...ANNUAL_MOSAIC_2025, ...layerConfigChanges({startYear: 2014, endYear: 2024}, ANNUAL_MOSAIC_2025)}

        await showLayer(AREA, shown({...reconciled, visParams: NIR}))
        expect(isOpen(AREA)).toBe(false)
        earthEngine.histograms.length = 0
        await openEditor(AREA, {visParams: NIR})

        expect(earthEngine.histograms.map(({args}) => args)).toEqual([
            {visualizationType: 'mosaics', year: 2024, recipe: expect.objectContaining({id: 'landtrendr-1'}), aoi: undefined, band: 'nir', mapBounds: BOUNDS}
        ])
    })
})

const optionsOf = (area, label) => [...field(area, label).querySelectorAll('li')]
    .map(item => item.firstElementChild?.textContent)
