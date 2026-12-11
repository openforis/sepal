import {beforeEach, describe, expect, it} from 'vitest'

import {stubMessages} from '~test/stubMessages.test.fixtures'

// Masking's layer form, on the band-name question only. The rule itself is pure and tested in
// visualizationMatching.test.js; what is checked here is that Masking asks it about the presets it copied from its
// source, against the bands its layer read, and that the answer reaches the selector. How the selector resolves a
// selection against the options it is given is visualizationSelector.test.js's.
//
// Nothing renders: the form returns a plain element, and the assertions read its props.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))

const {MaskingImageLayer} = await import('~/app/home/body/process/recipe/masking/maskingImageLayer')

// A CCDC Segments asset. `ndvi` is not among its bands - the segments carry per-band coefficients, not the index
// itself - yet a Masking recipe over it still copies the CCDC presets, `ndvi` included.
const SEGMENT_BANDS = ['tStart', 'tEnd', 'tBreak', 'ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude']

const NDVI = {bands: ['ndvi'], type: 'continuous', palette: ['#ff0000', '#00ff00']}

const recipeOf = ({bands, visualizations}) => ({
    id: 'masking-1',
    type: 'MASKING',
    model: {imageToMask: {bands, visualizations}}
})

// The layer's read states each band a scalar: the band-name rule is what is under test here. That segments are arrays,
// and never drawn, is maskingSourceEvidence.test.js's.
const selectorOf = ({bands, visualizations, visParams}) => {
    const layerConfig = visParams ? {visParams} : {}
    const instance = new MaskingImageLayer({
        recipe: recipeOf({bands, visualizations}),
        source: {id: 'source-1'},
        layerConfig,
        imageOutput: {availableBands: Object.fromEntries(bands.map(name => [name, {dataType: {arrayDimensions: 0}}]))}
    })
    return {selector: instance.renderImageLayerForm(), layerConfig}
}

const presetBands = selector =>
    selector.props.presetOptions
        .flatMap(({options}) => options)
        .map(({visParams: {bands}}) => bands.join(', '))

describe('MaskingImageLayer preset options', () => {
    let selector

    beforeEach(() => {
        selector = selectorOf({
            bands: SEGMENT_BANDS,
            visualizations: [NDVI, {bands: ['ndvi_rmse']}]
        }).selector
    })

    it('drops a copied preset naming a band the source does not have', () => {
        expect(presetBands(selector)).not.toContain('ndvi')
    })

    it('keeps a copied preset whose band exists', () => {
        expect(presetBands(selector)).toContain('ndvi_rmse')
    })

    it('keeps a multi-band preset only when every one of its bands exists', () => {
        const {selector} = selectorOf({
            bands: SEGMENT_BANDS,
            visualizations: [
                {bands: ['ndvi_rmse', 'ndvi_magnitude']},
                {bands: ['ndvi_rmse', 'ndvi']}
            ]
        })
        expect(presetBands(selector)).toEqual(['ndvi_rmse, ndvi_magnitude'])
    })

    it('offers no presets when the source has no bands', () => {
        const {selector} = selectorOf({bands: [], visualizations: [NDVI]})
        expect(presetBands(selector)).toEqual([])
    })

    // The band descriptions rather than the names alone: a user-defined style is held to the same rule as a
    // preset, and that rule needs to know which bands are array-valued.
    it('passes the source bands to the selector, so user-defined styles follow the same rule', () => {
        expect(Object.keys(selector.props.availableBands)).toEqual(SEGMENT_BANDS)
    })
})

describe('MaskingImageLayer stale selection', () => {
    // Masking filters candidates and nothing else. The selection is the user's saved intent, and nothing
    // overwrites it to fix a display problem - the layer and its palette are withheld instead.
    it('passes the selection through without rewriting it', () => {
        const {selector, layerConfig} = selectorOf({
            bands: SEGMENT_BANDS,
            visualizations: [NDVI, {bands: ['ndvi_rmse']}],
            visParams: NDVI
        })
        expect(layerConfig.visParams).toEqual(NDVI)
        expect(selector.props.selectedVisParams).toBe(layerConfig.visParams)
    })
})

// An inherited style is the source's, offered here to be chosen or cloned. Two of them can describe the
// same bands, and a selection names one of them in particular.
describe('MaskingImageLayer inherited styles', () => {
    const RED = {id: 'v-red', bands: ['red'], type: 'continuous', palette: ['#100', '#200']}
    const ALSO_RED = {id: 'v-red-2', bands: ['red'], type: 'continuous', palette: ['#300', '#400']}

    const twoOverOneBand = visParams => selectorOf({
        bands: ['red'],
        visualizations: [RED, ALSO_RED],
        visParams
    })

    it('offers each of two styles over the same bands', () => {
        const {selector} = twoOverOneBand()

        expect(selector.props.presetOptions[0].options.map(({value}) => value))
            .toEqual(['v-red', 'v-red-2'])
    })

    // `userDefined` is what the selector reads to offer editing and removal. An inherited style is neither
    // this recipe's to edit nor its to delete.
    it('offers them as styles to clone, not to edit', () => {
        const {selector} = twoOverOneBand()

        expect(selector.props.presetOptions[0].options
            .every(({visParams}) => visParams.userDefined === undefined)).toBe(true)
    })

    it('still knows an unidentified preset by its bands', () => {
        const {selector} = selectorOf({bands: ['red'], visualizations: [{bands: ['red'], type: 'continuous'}]})

        expect(selector.props.presetOptions[0].options.map(({value}) => value)).toEqual(['red'])
    })
})

describe('MaskingImageLayer with a fully valid source', () => {
    const bands = ['red', 'nir', 'swir1']
    const visualizations = [{bands: ['red', 'nir', 'swir1']}, {bands: ['nir']}]

    it('offers every copied preset', () => {
        const {selector} = selectorOf({bands, visualizations})
        expect(presetBands(selector)).toEqual(['red, nir, swir1', 'nir'])
    })
})
