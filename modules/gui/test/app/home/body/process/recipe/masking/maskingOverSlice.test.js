import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {watchEvidence} from '../sources/observedEvidenceWatch.test.fixtures'

// A Masking recipe over a saved CCDC Slice. The Slice has never been opened, so it holds no runtime evidence
// of its own and - once the source panel stopped writing them - no copied description either. What it offers
// has to be resolved as part of resolving Masking's dependencies, or Masking gets bands with no presets.
//
// The Slice's own resolution is the real one, reached through the registry the way production reaches it.

const bands$ = vi.fn()
const assetMetadata$ = vi.fn()
stubPanelApi(() => ({
    gee: {
        bands$: (...args) => bands$(...args),
        assetMetadata$: (...args) => assetMetadata$(...args)
    }
}))
stubMessages(key => key)

const {registerRecipeTypes} = await import('~/app/home/body/process/recipeTypes')
const {maskingObservation} = await import('~/app/home/body/process/recipe/masking/maskingSourceEvidence')

let withdrawTypes
const watches = []

beforeEach(() => {
    bands$.mockReset()
    assetMetadata$.mockReset()
    withdrawTypes = registerRecipeTypes()
})

afterEach(() => {
    watches.splice(0).forEach(({dispose}) => dispose())
    withdrawTypes()
})

const NDVI_TEMPLATE = {id: 't-ndvi', bands: ['ndvi'], type: 'continuous'}
const HARMONIC_TEMPLATE = {
    id: 't-harmonic',
    bands: ['ndvi_phase_1', 'ndvi_amplitude_1', 'ndvi_rmse'],
    type: 'hsv'
}

// Saved with a reference and nothing else - no copied bands, base bands or templates.
const savedSlice = () => ({
    id: 'slice-1',
    type: 'CCDC_SLICE',
    model: {
        source: {type: 'RECIPE_REF', id: 'ccdc-1'},
        date: {dateType: 'SINGLE', date: '2020-06-01'},
        options: {gapStrategy: 'MASK', harmonics: 3}
    }
})

const ccdc = () => ({
    id: 'ccdc-1',
    type: 'CCDC',
    model: {
        dates: {startDate: '2015-01-01', endDate: '2021-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}},
        options: {corrections: []},
        ccdcOptions: {dateFormat: 1},
    }
})

const maskingOver = sourceId => ({
    id: 'masked-1',
    type: 'MASKING',
    model: {imageToMask: {type: 'RECIPE_REF', id: sourceId}}
})

// The masking recipe's evidence watched as its editor watches it.
const sync = props => {
    const watched = watchEvidence(maskingObservation, props)
    watches.push(watched)
    return watched
}

describe('masking a saved slice that has never been opened', () => {
    const open = () => sync({
        recipe: maskingOver('slice-1'),
        loadedRecipes: {'slice-1': savedSlice(), 'ccdc-1': ccdc()}
    })

    // The presets are the slice's, materialized against what the slice produces - which needs the CCDC
    // recipe behind it, resolved as part of this operation rather than by opening the slice.
    it('takes the presets the slice offers, resolved through its own source', () => {
        const {start, evidence} = open()

        start()

        const bandSets = evidence()[0].visualizations.map(({bands}) => bands.join())

        expect(bandSets).toEqual(expect.arrayContaining(['ndvi', 'ndvi_phase_1,ndvi_amplitude_1,ndvi_rmse']))
    })

    it('reads nothing from Earth Engine to describe a recipe-backed source', () => {
        const {start} = open()

        start()

        expect(bands$).not.toHaveBeenCalled()
        expect(assetMetadata$).not.toHaveBeenCalled()
    })
})

describe('masking a slice whose own source is gone', () => {
    it('offers no presets rather than guessing at them', () => {
        const {start, evidence} = sync({
            recipe: maskingOver('slice-1'),
            loadedRecipes: {'slice-1': savedSlice()}
        })

        start()

        expect(evidence()[0].status).toBe('UNAVAILABLE')
    })
})

describe('masking a slice with runtime source evidence', () => {
    it('reads again when the source\'s evidence changes, and not when the same evidence is published again', () => {
        const sliceEvidence = visualizations => ({
            sourceKey: 'RECIPE_REF:ccdc-1', status: 'OBSERVED', segments: {visualizations}
        })
        const source = {...savedSlice(), ui: {sourceEvidence: sliceEvidence([NDVI_TEMPLATE, HARMONIC_TEMPLATE])}}
        const loadedRecipes = {[source.id]: source, 'ccdc-1': ccdc()}
        const {start, rerender, evidence} = sync({recipe: maskingOver(source.id), loadedRecipes})
        start()
        const publishes = evidence => rerender({loadedRecipes: {
            ...loadedRecipes,
            [source.id]: {...source, ui: {sourceEvidence: evidence}}
        }})

        publishes(sliceEvidence([NDVI_TEMPLATE, HARMONIC_TEMPLATE]))
        expect(evidence()).toHaveLength(1)
        publishes(sliceEvidence([NDVI_TEMPLATE]))

        expect(evidence()).toHaveLength(2)
    })

    it('stops assigning saved template identities once their source provenance changes', () => {
        const asset = {type: 'ASSET', id: 'users/test/segments'}
        assetMetadata$.mockReturnValue(of({
            bandNames: ['ndvi_coefs'],
            properties: {visualization_0_bands: 'ndvi', visualization_0_type: 'continuous'}
        }))
        const source = {
            ...savedSlice(),
            model: {...savedSlice().model, source: asset},
            ui: {savedLayerSource: `ASSET:${asset.id}`},
            layers: {areas: {center: {imageLayer: {
                sourceId: 'this-recipe', layerConfig: {visParams: NDVI_TEMPLATE}
            }}}}
        }
        const {start, rerender, evidence} = sync({
            recipe: maskingOver(source.id),
            loadedRecipes: {[source.id]: source}
        })
        start()
        expect(evidence()[0].visualizations[0].id).toBe(NDVI_TEMPLATE.id)

        rerender({loadedRecipes: {
            [source.id]: {...source, ui: {savedLayerSource: 'ASSET:users/test/previous'}}
        }})

        expect(evidence()).toHaveLength(2)
        expect(evidence()[1].visualizations[0].id).not.toBe(NDVI_TEMPLATE.id)
    })
})
