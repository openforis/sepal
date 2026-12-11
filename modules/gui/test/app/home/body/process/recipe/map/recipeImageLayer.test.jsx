import _ from 'lodash'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider, useSelector} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, Observable, of, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import bandMath from '~/app/home/body/process/recipe/bandMath/bandMath'
import baytsAlertsType from '~/app/home/body/process/recipe/baytsAlerts/baytsAlerts'
import baytsHistoricalType from '~/app/home/body/process/recipe/baytsHistorical/baytsHistorical'
import ccdcType from '~/app/home/body/process/recipe/ccdc/ccdc'
import classificationType from '~/app/home/body/process/recipe/classification/classification'
import {getPreSetVisualizations as classificationPresets} from '~/app/home/body/process/recipe/classification/visualizations'
import landTrendrType from '~/app/home/body/process/recipe/landTrendr/landTrendr'
import maskingType from '~/app/home/body/process/recipe/masking/masking'
import opticalMosaicType from '~/app/home/body/process/recipe/opticalMosaic/opticalMosaic'
import {createRecipeOutput, productArgs} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import radarMosaicType from '~/app/home/body/process/recipe/radarMosaic/radarMosaic'
import {visualizations as radarPresets} from '~/app/home/body/process/recipe/radarMosaic/visualizations'
import regressionType from '~/app/home/body/process/recipe/regression/regression'
import remappingType from '~/app/home/body/process/recipe/remapping/remapping'
import stackType from '~/app/home/body/process/recipe/stack/stack'
import unsupervisedClassificationType from '~/app/home/body/process/recipe/unsupervisedClassification/unsupervisedClassification'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider, useSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as previewModule from '~/app/home/map/layer/earthEngineImageLayer'
import {MapAreaContext} from '~/app/home/map/mapAreaContext'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {SplitContext} from '~/widget/split/splitContext'
import {TabContext} from '~/widget/tabs/tabContext'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '../../recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '../../recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '../../recipeSession/recipeStorage.test.fixtures'

// A recipe's image layer as the map mounts it (map.jsx): the layer source resolved for the area, over a real store,
// recipe session and source runtime. What the layer hands the renderer of its recipe type is recorded - the layer it
// draws and the output it read - and constructing a preview is what requests one: the map mounts it and Earth Engine is
// asked for its tiles. Only storage, Earth Engine's answers and the preview itself are faked.

const earth = {listing: [], recipeBands: [], assetBands: [], versions: {}, missing: new Set(), unreachable: new Set(), calls: [], held: false, pending: []}
const io = {storage: null}
const seen = {props: null, handed: [], runtime: null}
const previews = {constructed: []}

stubPanelApi(() => ({
    gee: {
        bands$: ({asset}) => {
            earth.calls.push(['bands', asset || 'recipe'])
            const answer = named(asset ? earth.assetBands : earth.recipeBands)
            return earth.held
                ? new Observable(subscriber => {
                    const request = {answer: () => {
                        subscriber.next(answer)
                        subscriber.complete()
                    }, fail: () => subscriber.error(new Error('Earth Engine unreachable'))}
                    earth.pending.push(request)
                    return () => _.pull(earth.pending, request)
                })
                : of(answer)
        },
        assetVersions$: ({ids}) => {
            const unreachable = ids.some(id => earth.unreachable.has(id))
            return unreachable
                ? throwError(() => new Error('Earth Engine unreachable'))
                : of({assets: ids.map(id => earth.missing.has(id)
                    ? {id, failure: {kind: 'DEFINITIVE', code: 'NOT_FOUND'}}
                    : {id, type: 'IMAGE', version: earth.versions[id] ?? 'v1'})})
        },
        recipeGeometry$: () => NEVER
    },
    recipe: {save$: request => io.storage.save$(request), load$: id => io.storage.load$(id), loadAll$: () => of(earth.listing)}
}))
stubMessages(key => [key].flat().join('.'))
stubPanelFunctions(Notifications, {error: () => {}})
stubPanelFunctions(previewModule, {
    EarthEngineImageLayer: class {
        constructor(args) {
            previews.constructed.push(this)
            Object.assign(this, args)
        }
        removeFromMap() {}
    }
})
registerPanelRecipeTypes(() => [
    bandMath(), radarMosaicType(), opticalMosaicType(), maskingType(), ccdcType(), landTrendrType(), baytsAlertsType(),
    baytsHistoricalType(), classificationType(), regressionType(), remappingType(), stackType(), unsupervisedClassificationType()
])

const recipeOutput = createRecipeOutput()
const named = names => names.map(name => ({name, arrayDimensions: 0}))
const resolveSource = createImageLayerSourceResolver(() => Renderer)

let root, container, store

beforeEach(() => {
    previews.constructed = []
    seen.props = null
    seen.handed = []
    earth.listing = LISTING
    earth.recipeBands = ['ndvi', 'evi']
    earth.assetBands = ['red', 'nir']
    earth.versions = {}
    earth.missing = new Set()
    earth.unreachable = new Set()
    earth.calls = []
    earth.held = false
    earth.pending = []
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('the render-time guard', () => {
    it('hands a layer for a selection that is still available, built from it', async () => {
        await open(generic({styles: [VALID]}), VALID)

        expect(previews.constructed).toHaveLength(1)
        expect(previews.constructed[0].visParams).toEqual(VALID)
        expect(layerHanded()).toBe(previews.constructed[0])
    })

    it('withholds any layer for a stale selection, the one already on screen included, and builds a fresh one for its replacement', async () => {
        await open(generic({styles: [VALID, STALE_SELECTION]}), VALID)
        const [first] = previews.constructed
        const rendered = seen.handed.length

        await select(STALE_SELECTION)

        expect(seen.handed[rendered]).toBe(null)
        expect(previews.constructed.map(({visParams}) => visParams)).toEqual([VALID, VALID])
        expect(layerHanded()).toBe(previews.constructed[1])
        expect(layerHanded()).not.toBe(first)
    })

    it('drops the layer when nothing is available, without building one', async () => {
        await open(generic({styles: [VALID]}), VALID)

        await edit(generic({styles: []}))

        expect(layerHanded()).toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })

    it('hands no layer when no style is offered at all', async () => {
        await open(generic({styles: []}), VALID)

        expect(layerHanded()).toBe(null)
        expect(previews.constructed).toEqual([])
    })

    describe('a recipe with no bands at all', () => {
        it('gets no layer and keeps the saved selection, which the source may make valid again', async () => {
            await open(generic({styles: [VALID], outputs: []}), VALID)

            expect(layerHanded()).toBe(null)
            expect(previews.constructed).toEqual([])
            expect(writes).toEqual([])
            expect(selectedVisualization()).toEqual(VALID)
        })
    })
})

// What a preview's pixels were read from beyond its recipes: the assets it reads and explicit refreshes. The
// description can stay exactly as it was while either changes the pixels.
describe('what a layer draws from beyond its recipes', () => {
    const drawn = async () => {
        await open(generic({styles: [VALID]}), VALID)
        return layerHanded()
    }

    it('draws again when an asset it reads reports a new token, though its description is unchanged', async () => {
        const first = await drawn()
        earth.versions[IMAGE] = 'v2'

        await reportFailureAbout(IMAGE)

        expect(layerHanded()).not.toBe(first)
        expect(previews.constructed).toHaveLength(2)
    })

    it('keeps its drawing while the asset reports the same token', async () => {
        const first = await drawn()

        await reportFailureAbout(IMAGE)

        expect(layerHanded()).toBe(first)
        expect(previews.constructed).toHaveLength(1)
    })

    it('keeps a drawing made after an asset change when credentials are replaced and the asset is read again', async () => {
        await drawn()
        earth.versions[IMAGE] = 'v2'
        await reportFailureAbout(IMAGE)
        const afterChange = layerHanded()

        await replaceCredentials()
        await reportFailureAbout(IMAGE)

        expect(layerHanded()).toBe(afterChange)
        expect(previews.constructed).toHaveLength(2)
    })

    it('draws again when it was explicitly refreshed', async () => {
        const first = await drawn()

        await refresh()

        expect(layerHanded()).not.toBe(first)
    })

    it('keeps its drawing when a check of an asset it reads cannot reach Earth Engine', async () => {
        const first = await drawn()
        earth.unreachable.add(IMAGE)

        await reportFailureAbout(IMAGE)

        expect(layerHanded()).toBe(first)
        expect(previews.constructed).toHaveLength(1)
    })

    it('is withheld while an asset it reads is found missing, and a fresh layer is drawn once it is found', async () => {
        const first = await drawn()
        earth.missing.add(IMAGE)

        await reportFailureAbout(IMAGE)
        expect(layerHanded()).toBe(null)

        earth.missing.delete(IMAGE)
        await refresh()

        expect(layerHanded()).not.toBe(null)
        expect(layerHanded()).not.toBe(first)
    })

    it('keeps the layer when evidence about its source is published again', async () => {
        const first = await drawn()

        await edit({...generic({styles: [VALID]}), ui: {initialized: true, sourceEvidence: {sourceKey: 'RECIPE_REF:source-1', status: 'OBSERVED', visualizations: [ALTERNATIVE]}}})

        expect(layerHanded()).toBe(first)
        expect(previews.constructed).toHaveLength(1)
    })
})

// A preview is rebuilt for what it was computed from, and for nothing else. The map's own layout lives
// inside the recipe, so configuring an area that shows something else saves the recipe - and the server
// answers with a revision, which is a fact about the save rather than about the image.
describe('what the preview is rebuilt for', () => {
    const withOtherArea = ({visParams, revision}) => {
        const recipe = generic({styles: [VALID, ALTERNATIVE]})
        return {...recipe, revision, layers: {...recipe.layers, areas: {'center-right': {imageLayer: {layerConfig: {visParams}}}}}}
    }

    it('keeps it when another area is restyled and the save is acknowledged', async () => {
        await open(withOtherArea({visParams: {id: 'asset-grey'}, revision: 7}), VALID)
        const first = layerHanded()

        await edit(withOtherArea({visParams: {id: 'asset-colour'}, revision: 7}))
        await edit(withOtherArea({visParams: {id: 'asset-colour'}, revision: 8}))

        expect(layerHanded()).toBe(first)
        expect(previews.constructed).toHaveLength(1)
    })

    // Same bands, different pixels: what the preview shows changed even though nothing about its shape did.
    it('rebuilds it after a computation change that produces the same bands', async () => {
        await open(generic({styles: [VALID]}), VALID)
        const first = layerHanded()

        await edit(generic({styles: [VALID], model: {threshold: 0.5}}))

        expect(layerHanded()).not.toBe(first)
        expect(previews.constructed).toHaveLength(2)
    })

    it('rebuilds it when the displayed visualization changes', async () => {
        await open(generic({styles: [VALID, ALTERNATIVE]}), VALID)
        const first = layerHanded()

        await select(ALTERNATIVE)

        expect(layerHanded()).not.toBe(first)
        expect(previews.constructed.map(({visParams}) => visParams)).toEqual([VALID, ALTERNATIVE])
    })

    it('rebuilds it when the recipe is retiled', async () => {
        await open(generic({styles: [VALID]}), VALID)
        const first = layerHanded()

        await edit({...generic({styles: [VALID]}), retile: 64})

        expect(layerHanded()).not.toBe(first)
        expect(previews.constructed).toHaveLength(2)
    })
})

// The layer forms that choose their own visualization hold it to the rule themselves (selfManagedLayerSelection.test.js),
// so the layer neither gates their drawing on the candidates nor writes a selection for them.
describe('a self-managed recipe type', () => {
    const changes = visParams => ({visualizationType: 'changes', visParams})

    // The guard must stand down wherever generic reconciliation does, or it would withhold a layer that nothing
    // is going to reconcile.
    it('is drawn for a selection the generic rule would find stale', async () => {
        await open(landTrendr({aoi: DRAWN_AOI}), STALE_SELECTION, {layerConfig: changes(STALE_SELECTION)})

        expect(layerHanded()).not.toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })

    it('is left to make its own first selection', async () => {
        await open(landTrendr({aoi: DRAWN_AOI}), undefined, {layerConfig: {visualizationType: 'changes'}})

        expect(writes).toEqual([])
    })

    // An annual mosaic of a year that is no year has no image to draw.
    it('gets no layer when its output cannot be previewed, even though it manages its own visualizations', async () => {
        await open(landTrendr({aoi: DRAWN_AOI}), VALID, {layerConfig: {visualizationType: 'mosaics', year: '2020', visParams: VALID}})

        expect(layerHanded()).toBe(null)
    })
})

describe('a drawing kept while its output is read again', () => {
    it('is not kept for a selection the layer no longer shows', async () => {
        await open(generic({styles: [VALID, ALTERNATIVE]}), VALID)
        earth.held = true

        await replaceCredentials()
        await select(ALTERNATIVE)

        expect(layerHanded()).toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })
})

// Whether the recipe's own configuration refuses the output takes the drawing away, as a finding of its sources does.
describe('a Classification drawn from its training points', () => {
    const point = value => ({x: value, y: value, class: value})
    const classification = referenceData => ({
        id: ID,
        type: 'CLASSIFICATION',
        revision: 1,
        ui: {initialized: true},
        model: {
            inputImagery: {images: [{imageId: 'img-1', type: 'ASSET', id: IMAGE, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', class: 'IMAGE_BANDS', included: ['red', 'nir']}]}]},
            legend: {entries: [{id: 'forest', value: 1, label: 'Forest', color: '#006400'}, {id: 'water', value: 2, label: 'Water', color: '#0000ff'}]},
            trainingData: {dataSets: [{dataSetId: 'collected', name: 'Collected', type: 'COLLECTED', referenceData}]},
            auxiliaryImagery: [],
            classifier: {type: 'RANDOM_FOREST', numberOfTrees: 25}
        }
    })

    it('is withheld once its points are of one class, though what it shows is unchanged', async () => {
        const trained = classification([point(1), point(2)])
        await open(trained, classificationPresets(trained)[0])
        expect(layerHanded()).not.toBe(null)

        await edit(classification([point(1)]))

        expect(layerHanded()).toBe(null)
    })
})

describe('visualization reconciliation', () => {
    // Having no candidate is a fact about the source right now; the selection is the user's saved intent. Writing
    // the first over the second destroys something a source change would have restored, so nothing is written
    // here at all. Suppressing what the selection would otherwise present is the renderer's job, not the store's.
    describe('when no visualization is available', () => {
        it('leaves the selection alone, on mount and on update', async () => {
            await open(generic({styles: []}), VALID)

            await edit(generic({styles: []}))

            expect(writes).toEqual([])
            expect(selectedVisualization()).toEqual(VALID)
        })

        // The old mount path dispatched `visualizations[0]` whenever no selection was set, which with no
        // candidates wrote an undefined selection into the layer config.
        it('does not write an undefined selection when nothing has ever been selected', async () => {
            await open(generic({styles: []}), undefined)

            expect(writes).toEqual([])
        })

        it('keeps the saved selection through an empty period and reuses it when candidates return', async () => {
            await open(generic({styles: []}), VALID)

            await edit(generic({styles: [VALID]}))

            expect(writes).toEqual([])
            expect(layerHanded()).not.toBe(null)
            expect(previews.constructed[0].visParams).toEqual(VALID)
        })

        it('keeps the saved selection through an empty period and replaces it when other candidates return', async () => {
            await open(generic({styles: []}), STALE_SELECTION)

            await edit(generic({styles: [VALID, ALTERNATIVE]}))

            expect(writes.map(({visParams}) => visParams)).toEqual([VALID])
        })

        // SepalMap owns removal. The rendered null reaches MapAreaLayout first, which calls removeLayer and
        // cancels the instance through its replaying cancel subject. Keeping the reference would hand that cancelled
        // instance back the next time watchedProps happen to match - a layer that can never add itself to a map again.
        it('relinquishes its layer, and builds a fresh one when the candidates return, never the cancelled one', async () => {
            await open(generic({styles: [VALID]}), VALID)
            const first = layerHanded()
            const removed = []
            first.removeFromMap = () => removed.push('removed')

            await edit(generic({styles: []}))
            expect(layerHanded()).toBe(null)
            await edit(generic({styles: [VALID]}))

            expect(layerHanded()).not.toBe(first)
            expect(previews.constructed).toHaveLength(2)
            expect(removed).toEqual([])
            expect(writes).toEqual([])
        })
    })
})

// Which visualization a layer shows, over a Radar Mosaic's real presentation and presets. The first candidate is the
// picker's first: the recipe's own styles, then its presets in the order its form offers them.
describe('choosing a visualization', () => {
    const POINT_IN_TIME_FIRST = ['VV', 'VH', 'ratio_VV_VH']
    const TIME_SCAN_FIRST = ['VV_max', 'VH_min', 'NDCV']
    const [TIME_SCAN_STYLE] = radarPresets.TIME_SCAN
    const DAY_OF_YEAR_STYLE = radarPresets.METADATA[0]
    const VV_STYLE = {id: 'vv-style', bands: ['VV'], type: 'continuous'}
    const bandsOf = changes => changes.map(({visParams}) => visParams.bands)

    // A new recipe opens on a period, and the dates panel may replace it with a target date before setup completes.
    it('writes nothing while the recipe is being set up', async () => {
        await open(radarMosaic({dates: PERIOD, initialized: false}), undefined)

        await edit(radarMosaic({dates: PERIOD, initialized: false}))

        expect(writes).toEqual([])
        expect(layerHanded()).toBe(null)
    })

    it.each([
        ['a target date', TARGET_DATE, POINT_IN_TIME_FIRST],
        ['a period', PERIOD, TIME_SCAN_FIRST]
    ])('selects the first visualization once setup completes on %s', async (_name, dates, first) => {
        await open(radarMosaic({dates: PERIOD, initialized: false}), undefined)

        await edit(radarMosaic({dates}))

        expect(bandsOf(writes)).toEqual([first])
        expect(layerHanded()).not.toBe(null)
        expect(previews.constructed[0].visParams.bands).toEqual(first)
    })

    it('replaces a restored selection the output no longer offers with the first candidate', async () => {
        await open(radarMosaic(), TIME_SCAN_STYLE)

        expect(bandsOf(writes)).toEqual([POINT_IN_TIME_FIRST])
        expect(layerHanded()).not.toBe(null)
        expect(previews.constructed.at(-1).visParams.bands).toEqual(POINT_IN_TIME_FIRST)
    })

    it('replaces a selection the output stops offering once the recipe is initialized', async () => {
        await open(radarMosaic({dates: PERIOD}), TIME_SCAN_STYLE)
        writes.length = 0

        await edit(radarMosaic({dates: TARGET_DATE}))

        expect(bandsOf(writes)).toEqual([POINT_IN_TIME_FIRST])
        expect(previews.constructed.at(-1).visParams.bands).toEqual(POINT_IN_TIME_FIRST)
    })

    it.each([
        ['a preset other than the first', [], DAY_OF_YEAR_STYLE],
        ['a user-defined style', [VV_STYLE], VV_STYLE]
    ])('keeps %s that the output still offers', async (_name, styles, selected) => {
        await open(radarMosaic({styles}), selected)

        await edit(radarMosaic({styles}))

        expect(writes).toEqual([])
        expect(layerHanded()).not.toBe(null)
        expect(previews.constructed[0].visParams).toEqual(selected)
    })

    describe('a Radar Mosaic whose area of interest the session does not hold', () => {
        const AOI = {id: 'aoi-1', type: 'RADAR_MOSAIC', model: radarMosaic().model}
        const unheld = () => open(radarMosaic({aoi: {type: 'RECIPE', id: 'aoi-1'}}), TIME_SCAN_STYLE, {stored: [AOI], held: true})

        it('keeps its selection while its output is described, then reconciles it against the answer', async () => {
            await unheld()
            expect(writes).toEqual([])
            expect(layerHanded()).toBe(null)

            await act(async () => io.storage.answer('aoi-1'))
            await settled()

            expect(bandsOf(writes)).toEqual([POINT_IN_TIME_FIRST])
        })

        it('keeps its selection when its output cannot be described, and reconciles it once described again', async () => {
            await unheld()

            await act(async () => io.storage.fail('aoi-1'))
            await settled()
            expect(writes).toEqual([])
            expect(layerHanded()).toBe(null)

            await replaceCredentials()
            await act(async () => io.storage.answer('aoi-1'))
            await settled()

            expect(bandsOf(writes)).toEqual([POINT_IN_TIME_FIRST])
        })

        it('draws nothing over invalid dependencies, though a visualization is selected', async () => {
            const cyclic = {...AOI, model: {...AOI.model, aoi: {type: 'RECIPE', id: ID}}}
            await open(radarMosaic({aoi: {type: 'RECIPE', id: 'aoi-1'}}), radarPresets.POINT_IN_TIME[0], {stored: [cyclic]})

            expect(selectedVisualization()).toEqual(radarPresets.POINT_IN_TIME[0])
            expect(layerHanded()).toBe(null)
        })
    })
})

// What the layer acquires about its output, and what it draws from the answer. The real graph builder, shared
// declarations and read run; Earth Engine and storage answer when a case says so.
describe('acquiring what the layer shows', () => {
    const BLUE_STYLE = {id: 'blue-style', bands: ['blue'], type: 'continuous'}
    const MASK = 'users/x/mask'

    it('draws masking over an optical mosaic the session holds at once, acquiring nothing', async () => {
        await open(masking({mask: {type: 'RECIPE_REF', id: 'mosaic-1'}, styles: [BLUE_STYLE]}), BLUE_STYLE, {loaded: [mosaic()]})

        expect(layerHanded()).not.toBe(null)
        expect(earth.calls).toEqual([])
    })

    // Running it builds the mask, which is observed before anything is drawn.
    it('waits for a mask asset to be observed before drawing masking over an optical mosaic', async () => {
        earth.held = true

        await open(masking({mask: {type: 'ASSET', id: MASK}, styles: [BLUE_STYLE]}), BLUE_STYLE, {loaded: [mosaic()]})

        expect(layerHanded()).toBe(null)
        expect(earth.calls).toEqual([['bands', MASK]])

        await act(async () => earth.pending.forEach(request => request.answer()))
        await settled()

        expect(layerHanded()).not.toBe(null)
    })

    // Whether it can run is read again as its description is: what was drawn stays while that is loaded again or cannot
    // be had for now, and goes once something is found to keep it from running.
    describe('masking drawn once its mask asset was observed', () => {
        const drawnMasking = async () => {
            earth.held = true
            await open(masking({mask: {type: 'ASSET', id: MASK}, styles: [BLUE_STYLE]}), BLUE_STYLE, {loaded: [mosaic()]})
            await act(async () => earth.pending.forEach(request => request.answer()))
            await settled()
            return layerHanded()
        }

        it('keeps its drawing while the mask is observed again, and when it cannot be for now', async () => {
            const drawn = await drawnMasking()
            expect(drawn).not.toBe(null)

            await replaceCredentials()
            expect(earth.pending).not.toEqual([])
            expect(layerHanded()).toBe(drawn)
            await act(async () => earth.pending.forEach(request => request.fail()))
            await settled()

            expect(layerHanded()).toBe(drawn)
            expect(previews.constructed).toHaveLength(1)
        })

        // The recipe and its style do not change: only what is known of the mask does, from being read again to being
        // found missing.
        it('is withheld once its mask is found missing, though it is read again at the same time', async () => {
            const drawn = await drawnMasking()
            await replaceCredentials()
            expect(earth.pending).not.toEqual([])
            expect(layerHanded()).toBe(drawn)
            earth.missing.add(MASK)

            await reportFailureAbout(MASK)

            expect(earth.pending).not.toEqual([])
            expect(layerHanded()).toBe(null)
        })

        it('is withheld once found unable to run, whatever it was drawn from', async () => {
            await drawnMasking()

            await edit(masking({mask: undefined, styles: [BLUE_STYLE]}))

            expect(layerHanded()).toBe(null)
        })
    })

    // Running it builds its input images, so without one it is not drawn, whatever its description says.
    it.each([
        ['a Classification', 'CLASSIFICATION', {legend: {entries: [{value: 1}, {value: 2}]}, trainingData: TRAINED, classifier: {type: 'RANDOM_FOREST'}}],
        ['a Regression', 'REGRESSION', {trainingData: TRAINED, classifier: {type: 'RANDOM_FOREST'}}],
        ['an Unsupervised Classification', 'UNSUPERVISED_CLASSIFICATION', {clusterer: {type: 'KMEANS', numberOfClusters: 5}}],
        ['a Stack', 'STACK', {bandNames: {bandNames: []}}],
        ['a Band Math', 'BAND_MATH', {calculations: {calculations: []}, outputBands: {outputImages: []}}],
        ['a Remapping', 'REMAPPING', {legend: {entries: [{value: 1, constraints: []}]}}]
    ])('withholds %s without input imagery, acquiring nothing', async (_case, type, model) => {
        await open({id: ID, type, revision: 1, model: {...model, inputImagery: {images: []}}, ...ownStyles([CLASS_STYLE])}, CLASS_STYLE)

        expect(layerHanded()).toBe(null)
        expect(earth.calls).toEqual([])
    })

    it('draws a Classification once an input image is added to it', async () => {
        const empty = {
            id: ID, type: 'CLASSIFICATION', revision: 1, ...ownStyles([CLASS_STYLE]),
            model: {inputImagery: {images: []}, legend: {entries: [{value: 1}, {value: 2}]}, trainingData: TRAINED, classifier: {type: 'RANDOM_FOREST'}}
        }
        await open(empty, CLASS_STYLE, {loaded: [mosaic()]})
        expect(layerHanded()).toBe(null)

        await edit({...empty, model: {...empty.model, inputImagery: {images: [MOSAIC_INPUT]}}})

        expect(layerHanded()).not.toBe(null)
    })

    it('keeps the display precision the optical mosaic presents for the cursor', async () => {
        await open({...mosaic(), ...ownStyles([BLUE_STYLE])}, BLUE_STYLE)

        expect(previews.constructed[0].dataTypes.blue).toMatchObject({precision: 'int'})
    })

    describe('a count layer whose dependency the session does not hold', () => {
        const COUNT_STYLE = {id: 'count-style', bands: ['count'], type: 'continuous'}
        const countLayer = (visParams = COUNT_STYLE, layerConfig = {visualizationType: 'COUNT', visParams}) =>
            open({...ccdc({aoi: {type: 'RECIPE', id: 'aoi-1'}}), ...ownStyles([COUNT_STYLE])}, visParams, {layerConfig, stored: [AOI_RECORD], held: true})
        const answerAoi = async () => {
            await act(async () => io.storage.answer('aoi-1'))
            await settled()
        }

        it('only completes the dependencies, never describing the output it does not show', async () => {
            await countLayer()

            expect(io.storage.reads()).toContain('aoi-1')
            expect(earth.calls).toEqual([])
        })

        it('is withheld until they are known to be sound, then drawn', async () => {
            await countLayer()
            expect(layerHanded()).toBe(null)

            await answerAoi()

            expect(layerHanded()).not.toBe(null)
        })

        it('requests its preview with the arguments naming its product, as its editor does', async () => {
            await countLayer()
            await answerAoi()

            const {recipe, layerConfig} = seen.props
            expect(previewRequestOf(previews.constructed[0])).toEqual({
                recipe: _.omit(recipe, ['ui', 'layers', 'revision']),
                ...productArgs(recipe, layerConfig),
                visParams: COUNT_STYLE
            })
            expect(productArgs(recipe, layerConfig)).toEqual({visualizationType: 'COUNT'})
        })

        it('asks for the count it offers before its form has written the mode', async () => {
            await countLayer(COUNT_STYLE, {visParams: COUNT_STYLE})
            await answerAoi()

            expect(previews.constructed[0].previewRequest.visualizationType).toBe('COUNT')
        })

        it('is withheld, keeping its selection, when one cannot be read', async () => {
            await countLayer()

            await act(async () => io.storage.fail('aoi-1'))
            await settled()

            expect(layerHanded()).toBe(null)
            expect(writes).toEqual([])
        })

        it('rebuilds the preview on a restyle without acquiring anything again', async () => {
            await countLayer()
            await answerAoi()
            const reads = io.storage.reads().length
            const restyled = {...COUNT_STYLE, palette: ['#000000', '#ffffff']}

            await edit({...seen.props.recipe, ...ownStyles([restyled])})
            await select(restyled)

            expect(io.storage.reads()).toHaveLength(reads)
            expect(layerHanded()).not.toBe(null)
            expect(previews.constructed.at(-1).visParams).toEqual(restyled)
        })

        // Credentials change how later requests authenticate, not the pixels already shown.
        it('keeps its drawing when credentials change, while what it needs is acquired again and once it is', async () => {
            await countLayer()
            await answerAoi()
            const drawn = layerHanded()

            await replaceCredentials()
            expect(layerHanded()).toBe(drawn)
            await answerAoi()

            expect(layerHanded()).toBe(drawn)
            expect(previews.constructed).toHaveLength(1)
        })
    })

    // The year is the product's, not the records': another year is described again from the recipe, while what was
    // acquired about its dependencies still holds.
    describe('a LandTrendr annual mosaic whose dependency the session does not hold', () => {
        const RGB = {id: 'rgb', bands: ['red', 'green', 'blue'], type: 'rgb'}
        const annualMosaic = year => ({visualizationType: 'mosaics', year, visParams: RGB})

        it('rebuilds the preview for another year, reusing what it acquired', async () => {
            await open({...landTrendr({aoi: {type: 'RECIPE', id: 'aoi-1'}}), ...ownStyles([])}, RGB, {layerConfig: annualMosaic(2018), stored: [AOI_RECORD], held: true})
            await act(async () => io.storage.answer('aoi-1'))
            await settled()
            const reads = io.storage.reads().length

            await act(async () => actionBuilder('SET_YEAR').assign(['process.loadedRecipes', ID, LAYER_CONFIG], {year: 2019}).dispatch())
            await settled()

            expect(layerHanded()).not.toBe(null)
            expect(io.storage.reads()).toHaveLength(reads)
            expect(previews.constructed.map(({previewRequest: {visualizationType, year}}) => ({visualizationType, year})))
                .toEqual([{visualizationType: 'mosaics', year: 2018}, {visualizationType: 'mosaics', year: 2019}])
        })
    })

    // The position is the product's, not the records': the other one is described again from the recipe, while what was
    // acquired about its dependencies still holds.
    describe('a BAYTS Alerts radar observation whose reference the session does not hold', () => {
        const VV = {id: 'vv', type: 'continuous', bands: ['VV'], min: [-20], max: [0]}
        const shownAt = position => open({...baytsAlerts(), ...ownStyles([])}, VV, {layerConfig: {visualizationType: position, visParams: VV}, stored: [BAYTS_HISTORICAL], held: true})
        const answerReference = async () => {
            await act(async () => io.storage.answer('bayts-historical-1'))
            await settled()
        }

        it('only completes the dependencies, then requests its preview with the arguments its editor reads it by', async () => {
            await shownAt('first')
            expect(earth.calls).toEqual([])
            expect(layerHanded()).toBe(null)

            await answerReference()

            const {recipe, layerConfig} = seen.props
            expect(previewRequestOf(previews.constructed[0])).toEqual({
                recipe: _.omit(recipe, ['ui', 'layers', 'revision']),
                ...productArgs(recipe, layerConfig),
                visParams: VV
            })
            expect(productArgs(recipe, layerConfig))
                .toEqual({visualizationType: 'first', previouslyConfirmed: 'exclude', minConfidence: 'high'})
        })

        it('rebuilds the preview for the other position, reusing what it acquired', async () => {
            await shownAt('first')
            await answerReference()
            const reads = io.storage.reads().length

            await act(async () => actionBuilder('SET_POSITION').assign(['process.loadedRecipes', ID, LAYER_CONFIG], {visualizationType: 'last'}).dispatch())
            await settled()

            expect(layerHanded()).not.toBe(null)
            expect(io.storage.reads()).toHaveLength(reads)
            expect(previews.constructed.map(({previewRequest: {visualizationType}}) => visualizationType)).toEqual(['first', 'last'])
        })

        it('is withheld when its reference cannot be read', async () => {
            await shownAt('first')

            await act(async () => io.storage.fail('bayts-historical-1'))
            await settled()

            expect(layerHanded()).toBe(null)
        })
    })

    it('withholds masking whose unread mask was deleted, keeping its selection', async () => {
        await open(masking({mask: {type: 'RECIPE_REF', id: 'deleted-mask'}, styles: [BLUE_STYLE]}), BLUE_STYLE, {loaded: [mosaic()]})

        expect(layerHanded()).toBe(null)
        expect(writes).toEqual([])
        expect(selectedVisualization()).toEqual(BLUE_STYLE)
    })
})

// The revision is the save's acknowledgement, not part of what is asked for.
const previewRequestOf = ({previewRequest}) => ({...previewRequest, recipe: _.omit(previewRequest.recipe, 'revision')})

const IMAGE = 'users/x/image'

// What a preview does when Earth Engine fails it over an asset it read: the runtime reads that asset again.
async function reportFailureAbout(asset) {
    await act(async () => previews.constructed.at(-1).onError(new Error(`Image.load: Asset '${asset}' not found`)))
    await settled()
}

async function replaceCredentials() {
    await act(async () => actionBuilder('REPLACE_CREDENTIALS')
        .set('user.currentUser.googleTokens.accessToken', `token-${Math.random()}`)
        .dispatch())
    await settled()
}

// An explicit refresh of the question the layer shows, as its source status offers it.
async function refresh() {
    const recipe = store.getState().process.loadedRecipes[ID]
    const {product} = recipeOutput.layer(recipe, selectFrom(recipe, LAYER_CONFIG))
    await act(async () => seen.runtime.refreshOutput({recipeId: ID, product}))
    await settled()
}

const ID = 'recipe-1'
const LISTING = [{id: ID, name: 'Recipe', type: 'BAND_MATH', revision: 1}]
const RED = {id: 'red-id', name: 'red'}
const NIR = {id: 'nir-id', name: 'nir'}
const INPUT = {imageId: 'img-1', name: 'i1', type: 'ASSET', id: 'users/x/image', includedBands: [RED, NIR], visualizations: []}
const OUTPUT = {...INPUT, outputBands: [{...RED, defaultOutputName: 'ndvi'}, {...NIR, id: 'evi-id', defaultOutputName: 'evi'}]}
const VALID = {id: 'valid', bands: ['ndvi']}
const ALTERNATIVE = {id: 'alternative', bands: ['evi']}
const STALE_SELECTION = {id: 'stale', bands: ['gone']}

// A Band Math recipe over one asset, whose own styles are those given. Its output is observed with the bands `earth`
// answers for it.
const generic = ({styles = [], outputs = [OUTPUT], model = {}}) => ({
    id: ID,
    type: 'BAND_MATH',
    revision: 1,
    ui: {initialized: true},
    layers: {userDefinedVisualizations: {'this-recipe': styles}},
    model: {inputImagery: {images: [INPUT]}, calculations: {calculations: []}, outputBands: {outputImages: outputs}, ...model}
})

const writes = []

// The recipe's own image in its center area, as the map renders it (map.jsx renderImageLayer), over a map that only
// takes layers.
async function open(recipe, visParams, {layerConfig = visParams === undefined ? {} : {visParams}, stored = [], held = false, loaded = []} = {}) {
    writes.length = 0
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: {[ID]: recipe, ...Object.fromEntries(loaded.map(record => [record.id, record]))},
            recipes: earth.listing = [recipe, ...stored].map(({id, type, revision}) => ({id, name: id, type, revision})),
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            projects: [],
            tabs: [{id: ID}]
        },
        assets: {user: [], other: []},
        dimensions: {width: 1024, height: 768}
    }
    io.storage = recipeStorage({records: stored, answerReads: !held})
    const opening = storedOpenRecipes(initialState, io.storage)
    store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    opening.openIn(store)
    actionBuilder('SELECT_VISUALIZATION')
        .set(['process.loadedRecipes', ID, LAYER_CONFIG], layerConfig)
        .dispatch()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <ActivationContext id='root'>
                <SourceRuntimeProvider>
                    <RuntimeProbe/>
                    <Recipe id={ID}>
                        <TabContext id={ID} busyIn$={new Subject()}>
                            <EventShield>
                                <PortalContainer/>
                                <PortalContainer id='panels'/>
                                <PortalContext id='panels'>
                                    <SplitContext.Provider value={{container, mode: 'grid', maximize: null}}>
                                        <CenterArea/>
                                    </SplitContext.Provider>
                                </PortalContext>
                            </EventShield>
                        </TabContext>
                    </Recipe>
                </SourceRuntimeProvider>
            </ActivationContext>
        </Provider>
    ))
    await settled()
}

const LAYER_CONFIG = 'layers.areas.center.imageLayer.layerConfig'
const MAP = {setLayer: () => {}, removeLayer: () => {}}
const SOURCE = {id: 'this-recipe', type: 'Recipe', sourceConfig: {recipeId: ID}}

const CenterArea = () => {
    const recipe = useSelector(state => state.process.loadedRecipes[ID])
    const layerConfig = selectFrom(recipe, LAYER_CONFIG)
    return (
        <MapAreaContext mapArea={{
            area: 'center',
            updateLayerConfig: changes => {
                writes.push(changes)
                actionBuilder('UPDATE_LAYER_CONFIG')
                    .assign(['process.loadedRecipes', ID, LAYER_CONFIG], changes)
                    .dispatch()
            },
            includeAreaFeatureLayerSource: () => {},
            excludeAreaFeatureLayerSource: () => {}
        }}>
            {resolveSource({recipe, source: SOURCE, layerConfig, map: MAP}).layerComponent}
        </MapAreaContext>
    )
}

// What the layer hands the renderer of its recipe type.
const Renderer = props => {
    seen.props = props
    seen.handed.push(props.layer)
    return null
}

const RuntimeProbe = () => {
    seen.runtime = useSourceRuntime()
    return null
}

const layerHanded = () => seen.handed.at(-1)

const selectedVisualization = () => selectFrom(store.getState(), ['process.loadedRecipes', ID, `${LAYER_CONFIG}.visParams`])

async function select(visParams) {
    await act(async () => actionBuilder('SELECT_VISUALIZATION')
        .assign(['process.loadedRecipes', ID, LAYER_CONFIG], {visParams})
        .dispatch())
    await settled()
}

// The recipe as its editors leave it: its content and view state replaced, its layout kept where it is not named, so the
// selection the layer keeps stays.
async function edit(recipe) {
    const {layers: current} = store.getState().process.loadedRecipes[ID]
    const layers = _.mergeWith(_.cloneDeep(current), recipe.layers, (_current, value) => _.isArray(value) ? value : undefined)
    await act(async () => actionBuilder('EDIT_RECIPE')
        .assign(['process.loadedRecipes', ID], {..._.omit(recipe, ['id', 'type', 'layers']), layers})
        .dispatch())
    await settled()
}

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}

const TARGET_DATE = {targetDate: '2024-06-01'}
const PERIOD = {fromDate: '2024-01-01', toDate: '2025-01-01'}
const DRAWN_AOI = {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [1, 0]]}

// On a target date over an area drawn on the map unless told otherwise, so that nothing it reads has to be loaded.
const radarMosaic = ({dates = TARGET_DATE, aoi = DRAWN_AOI, initialized = true, styles = []} = {}) => ({
    id: ID,
    type: 'RADAR_MOSAIC',
    revision: 1,
    model: {aoi, dates, options: {orbits: ['ASCENDING', 'DESCENDING']}},
    layers: {userDefinedVisualizations: {'this-recipe': styles}},
    ui: {initialized}
})

const ownStyles = styles => ({
    ui: {initialized: true},
    layers: {userDefinedVisualizations: {'this-recipe': styles}}
})

const mosaic = () => ({
    id: 'mosaic-1',
    type: 'MOSAIC',
    revision: 1,
    model: {
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100},
        compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}
    }
})

const masking = ({mask, styles}) => ({
    id: ID,
    type: 'MASKING',
    revision: 1,
    model: {imageToMask: {type: 'RECIPE_REF', id: 'mosaic-1'}, imageMask: mask},
    ...ownStyles(styles)
})

const CLASS_STYLE = {id: 'class-style', bands: ['class'], type: 'continuous'}

const TRAINED = {dataSets: [{type: 'COLLECTED', referenceData: [{x: 0.5, y: 0.5, class: 1}, {x: 0.6, y: 0.6, class: 2}]}]}

const MOSAIC_INPUT = {
    imageId: 'image-1', type: 'RECIPE_REF', id: 'mosaic-1',
    bandSetSpecs: [{id: 'image-bands', type: 'IMAGE_BANDS', included: ['red', 'nir']}]
}

// A recipe whose output needs nothing read, to stand where a recipe is read from storage.
const AOI_RECORD = {id: 'aoi-1', type: 'RADAR_MOSAIC', revision: 1, model: radarMosaic().model}

const ccdc = model => ({id: ID, type: 'CCDC', revision: 1, model})

const landTrendr = ({aoi}) => ({
    id: ID,
    type: 'LANDTRENDR',
    revision: 1,
    model: {
        aoi,
        dates: {startYear: 2014, endYear: 2021},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'},
        options: {corrections: ['SR']},
        landTrendrOptions: {}
    }
})

const BAYTS_HISTORICAL = {id: 'bayts-historical-1', type: 'BAYTS_HISTORICAL', revision: 1, model: {aoi: DRAWN_AOI, dates: {fromDate: '2023-01-01', toDate: '2024-01-01'}, options: {orbits: ['ASCENDING', 'DESCENDING']}}}

const baytsAlerts = () => ({
    id: ID,
    type: 'BAYTS_ALERTS',
    revision: 1,
    model: {
        reference: {type: 'RECIPE_REF', id: 'bayts-historical-1'},
        date: {monitoringEnd: '2024-01-01', monitoringDuration: 2, monitoringDurationUnit: 'months'},
        options: {orbits: ['ASCENDING', 'DESCENDING']},
        baytsAlertsOptions: {}
    }
})
