import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {withRecipe} from '~/app/home/body/process/recipeContext'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {disposeInstalledSessions, installStore, openStoredRecipe} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {createRecipeReads, SourceRuntimeProvider, withSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {compose} from '~/compose'
import {selectFrom} from '~/stateUtils'
import lookStyles from '~/style/look.module.css'
import {tooltipText} from '~/widget/tooltip.test.fixtures'
import widgetStyles from '~/widget/widget.module.css'

// Whether Change Alerts' reference authorizes Retrieve, composed as its editor composes it: the evidence lifecycle
// mounted beside a Retrieve, over a real store and source runtime. Earth Engine and storage are faked.

const fake = vi.hoisted(() => ({
    assets: {}, failing: new Set(), heldMetadata: null, failingPicker: new Set(), heldPickerMetadata: null, versions: {},
    heldVersions: null, missingVersions: new Set(), calls: [], segmentRequests: [], storage: null, heldLoads: null,
    failingLoads: new Set(), segmentBands: [], observationBands: [], graphs: [], heldObservations: null,
    cancelledObservations: [], heldSegments: null, cancelledSegments: [], heldAssetBands: null
}))
vi.mock('~/apiRegistry', async () => {
    const {Observable, of, throwError} = await import('rxjs')
    const read$ = (asset, {held, failing}) => {
        if (held) {
            return new Observable(subscriber => {
                held.push(() => {
                    subscriber.next(fake.assets[asset])
                    subscriber.complete()
                })
            })
        }
        return failing.has(asset)
            ? throwError(() => new Error('Earth Engine unreachable'))
            : of(fake.assets[asset])
    }
    return {default: {
        gee: {
            // The asset picker's read - for the date representation it prefills - names the types it allows; the evidence's
            // does not. They are told apart, and held or failed apart.
            assetMetadata$: ({asset, allowedTypes}) => {
                if (allowedTypes) {
                    fake.calls.push(['pickerMetadata', asset])
                    return read$(asset, {held: fake.heldPickerMetadata, failing: fake.failingPicker})
                }
                fake.calls.push(['assetMetadata', asset])
                return read$(asset, {held: fake.heldMetadata, failing: fake.failing})
            },
            datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}}),
            // Readiness observes an asset with the properties it records ({bands, properties}).
            bands$: ({asset, recipe, includeDataTypes, includeProperties}) => {
                fake.calls.push(['bands', asset || recipe?.id])
                const metadata = fake.assets[asset || recipe?.model?.assetDetails?.assetId]
                const bands = metadata?.bands.map(({id, data_type}) => ({name: id, arrayDimensions: data_type?.dimensions || 0}))
                if (metadata && includeProperties && fake.heldAssetBands) {
                    return new Observable(subscriber => {
                        fake.heldAssetBands.push(() => {
                            subscriber.next({bands, properties: metadata.properties || {}})
                            subscriber.complete()
                        })
                    })
                }
                return metadata ? of(includeProperties ? {bands, properties: metadata.properties || {}} : bands)
                    : recipe ? of(includeDataTypes ? [{name: 'ndvi', arrayDimensions: 0}] : ['ndvi'])
                        : throwError(() => new Error(`Asset ${asset} unavailable`))
            },
            // A pixel's segments as Earth Engine answers for them: the segment bands and, per band asked for, its fit.
            loadCCDCSegments$: ({recipe, bands}) => {
                fake.segmentRequests.push(recipe)
                fake.segmentBands.push(...bands)
                const answer = {
                    tStart: [2018], tEnd: [2024], tBreak: [0], numObs: [100], changeProb: [0],
                    ...Object.fromEntries(bands.flatMap(band => [
                        [`${band}_coefs`, [[0.1, 0, 0, 0, 0, 0, 0, 0]]], [`${band}_rmse`, [0.1]], [`${band}_magnitude`, [0]]
                    ]))
                }
                if (!fake.heldSegments) {
                    return of(answer)
                }
                return new Observable(subscriber => {
                    let answered = false
                    fake.heldSegments.push(() => {
                        answered = true
                        subscriber.next(answer)
                        subscriber.complete()
                    })
                    return () => answered || fake.cancelledSegments.push(...bands)
                })
            },
            loadTimeSeriesObservations$: ({bands}) => {
                fake.observationBands.push(...bands)
                if (!fake.heldObservations) {
                    return of({features: []})
                }
                return new Observable(subscriber => {
                    let answered = false
                    fake.heldObservations.push(() => {
                        answered = true
                        subscriber.next({features: []})
                        subscriber.complete()
                    })
                    return () => answered || fake.cancelledObservations.push(...bands)
                })
            },
            assetVersions$: ({ids}) => {
                fake.calls.push(['assetVersions', ids])
                const answer = () => ({assets: ids.map(id => fake.missingVersions.has(id)
                    ? {id, failure: {kind: 'DEFINITIVE', code: 'NOT_FOUND'}}
                    : {id, type: 'IMAGE', version: fake.versions[id] ?? 'v1'})})
                return fake.heldVersions
                    ? new Observable(subscriber => {
                        fake.heldVersions.push(() => {
                            subscriber.next(answer())
                            subscriber.complete()
                        })
                    })
                    : of(answer())
            }
        },
        recipe: {
            // Storage answers as the recipe module does, a read of a record it holds once let go while reads are held,
            // unless reading the record fails.
            load$: id => {
                fake.calls.push(['loadRecipe', id])
                if (fake.failingLoads.has(id)) {
                    return throwError(() => new Error(`Recipe ${id} could not be read`))
                }
                return fake.heldLoads && fake.storage.stored(id)
                    ? new Observable(subscriber => {
                        fake.heldLoads.push(() => fake.storage.load$(id).subscribe(subscriber))
                    })
                    : fake.storage.load$(id)
            },
            save$: request => fake.storage.save$(request),
            loadAll$: () => of(LISTING)
        }
    }}
})
vi.mock('~/translate', () => ({msg: (key, values) => values ? `${key} ${JSON.stringify(values)}` : Array.isArray(key) ? key.join('.') : key}))
vi.mock('~/widget/notifications', () => ({Notifications: {error: () => {}}}))
// Compression runs as it does, unless a case holds it to end a test while a save is still being compressed.
const compression = vi.hoisted(() => ({held: null}))
vi.mock('~/gzip', async importOriginal => {
    const {gzip$} = await importOriginal()
    const {Observable} = await import('rxjs')
    return {gzip$: content => compression.held
        ? new Observable(subscriber => {
            compression.held.push(() => {
                subscriber.next(content)
                subscriber.complete()
            })
        })
        : gzip$(content)}
})
// The editor's panels open with it, and close as they do when cancelled or applied; how they get opened is not what
// this exercises.
const panelActivations = vi.hoisted(() => ({}))
vi.mock('~/widget/activation/activatable', async () => {
    const {useState} = await import('react')
    return {
        withActivatable: ({id} = {}) => Component => props => {
            const [active, setActive] = useState(!['maskOptions', 'spatialSpeckleFilterOptions', 'multitemporalSpeckleFilterOptions'].includes(id))
            panelActivations[id] = () => setActive(true)
            return active
                ? <Component {...props} activatable={{active, activate: () => setActive(true), deactivate: () => setActive(false)}}/>
                : null
        }
    }
})
// Filled in once the modules registering these are imported: importing them from within the mock would never resolve.
// The map area menu's own activators open the visualization editor; nothing here opens it.
// A toolbar action's activator opens its panel: what it opens is recorded.
const opened = vi.hoisted(() => [])
vi.mock('~/widget/activation/activator', () => ({
    withActivators: (...ids) => Component => props => {
        const activatables = Object.fromEntries(ids
            .filter(id => id && typeof id === 'object' && !Array.isArray(id))
            .flatMap(Object.entries)
            .map(([key, idOf]) => [key, {active: false, canActivate: true, toggle: () => opened.push(idOf(props))}]))
        ids.filter(id => typeof id === 'string').forEach(id => activatables[id] = {active: false, activate: () => panelActivations[id]?.()})
        if (props.panels) {
            props.panels.forEach((id, index) => activatables[id] = {active: index === 0, activate: () => panelActivations[id]?.()})
        }
        return <Component {...props} activator={{activatables, updateActivatables: updates => updates.filter(({active}) => active).forEach(({id}) => panelActivations[id]?.())}}/>
    }
}))
const registry = vi.hoisted(() => ({}))
vi.mock('~/app/home/body/process/recipeTypeRegistry', () => ({getRecipeType: type => registry[type]}))
vi.mock('../ccdc/ccdcRecipe', () => ({getAllVisualizations: () => []}))
// A tooltip's text is rendered where it is attached, to be read without hovering.
vi.mock('~/widget/tooltip', () => ({
    Tooltip: ({msg, disabled, children}) => msg && !disabled && typeof msg !== 'function'
        ? <span data-tooltip={JSON.stringify([msg].flat().map(tooltipText).filter(value => typeof value === 'string'))}>{children}</span>
        : children
}))
// The graph renderer is the chart's output boundary: what it is given to draw is recorded.
vi.mock('../ccdc/ccdcGraph', () => ({
    CCDCGraph: props => {
        fake.graphs.push(props.chart)
        return null
    }
}))
// Constructing a preview layer is what requests a preview: the map mounts it and Earth Engine is asked for its tiles.
const previews = vi.hoisted(() => ({constructed: [], shown: undefined}))
vi.mock('~/app/home/map/layer/earthEngineImageLayer', () => ({
    EarthEngineImageLayer: class {
        constructor({previewRequest, watchedProps}) {
            previews.constructed.push(this)
            this.previewRequest = previewRequest
            this.watchedProps = watchedProps
        }
        removeFromMap() {}
    }
}))

const {SourceEvidenceSync} = await import('../sources/sourceEvidenceSync')
const {changeAlertsObservation} = await import('./referenceObservation')
const {withRetrieveOutput} = await import('../retrieve/withRetrieveOutput')
const {retrieveDecision} = await import('../retrieve/retrieveOutput')
const {CHECKED, CHECKING, readSourceRequirements} = await import('../requirements/sourceRequirements')
const {
    CHECKING_SOURCE, selectedSourceStatusOfState, sourceProblemsOfState, UNAVAILABLE_SOURCE, UNSUITABLE_SOURCE
} = await import('../requirements/selectedSourceStatus')
const {assetsMutated} = await import('~/app/home/body/browse/assets/assetMutations')
const {describeSegments$} = await import('../ccdc/segmentDescription')
const {mapProducts} = await import('./bands')
const {recipeAccess} = await import('../../recipeAccess')
const {CHART_OPERATIONS, ChartPixel} = await import('./panels/chartPixel')
const {requestGate} = await import('../requirements/sourceRequirements')
const {mapProductGate} = await import('../requirements/operationAvailability')
const {actionBuilder} = await import('~/action-builder')
const {PortalContainer, PortalContext} = await import('~/widget/portal')
const {RecipeImageLayer} = await import('../map/recipeImageLayer')
const {TabContext} = await import('~/widget/tabs/tabContext')
const {Subject} = await import('rxjs')
const {VisualizationSelector} = await import('~/app/home/map/imageLayerSource/visualizationSelector')
const {MapAreaContext} = await import('~/app/home/map/mapAreaContext')
const {Reference} = await import('./panels/reference/reference')
const {Sources} = await import('./panels/sources/sources')
const {Date: DatePanel} = await import('./panels/date/date')
const {PanelWizard} = await import('~/widget/panelWizard')
const {createCompositeOptions} = await import('../opticalMosaic/panels/compositeOptions/compositeOptions')
const {presentProcessingInputs, preserveProcessingCopies, settingsOf} = await import('./processingSettings')
const {defaultModel, initialSources} = await import('./changeAlertsRecipe')
const {initialSectionModel} = await import('../collections/initialSources')
const {Options: RadarOptions} = await import('../mosaic/panels/radarMosaicOptions/options')
const OpticalOptions = createCompositeOptions({id: 'options'})
const ProcessingOptions = compose(({settings, radar}) => radar
    ? <RadarOptions showStrongScatterers={false} presentInputs={presentProcessingInputs(settings)} modelToApply={preserveProcessingCopies(settings)}/>
    : <OpticalOptions forCollection title='Processing' presentInputs={presentProcessingInputs(settings)} modelToApply={preserveProcessingCopies(settings)}/>,
withRecipe(recipe => ({settings: settingsOf(recipe), radar: !!recipe.model.sources?.dataSets?.SENTINEL_1})))
const {EventShield} = await import('~/widget/eventShield')
const {ChartPixelButton} = await import('../charts/chartPixelButton')
const {RetrieveButton} = await import('../retrieve/retrieveButton')
const {MapContext} = await import('~/app/home/map/mapContext')
const {Toolbar} = await import('~/widget/toolbar/toolbar')
const {observedBands} = await import('./monitoringData')

// Change Alerts' own layer form is replaced by one that reports the layer it is given to draw, and shows the selector
// every layer form shows, where a layer says what is known of its sources.
const ChangeAlertsRenderer = ({layer, source, recipe}) => {
    previews.shown = layer
    return (
        <MapAreaContext mapArea={{area: 'center', updateLayerConfig: () => {}}}>
            <VisualizationSelector source={source} recipe={recipe}/>
        </MapAreaContext>
    )
}
const recipeRendererFor = type => type === 'CHANGE_ALERTS' ? ChangeAlertsRenderer : undefined

// Its source requirements as the type registers them: its reference's, its data sets' and its dates'.
const {default: changeAlertsRegistration} = await import('./changeAlerts')
registry.CHANGE_ALERTS = {sourceRequirements: changeAlertsRegistration().sourceRequirements, sourceObservation: changeAlertsObservation, mapProducts, observedBands, initialSources}
registry.CCDC = {id: 'CCDC', describeSegments$}

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ALERTS = 'alerts-1'
const SEGMENTS_ASSET = 'users/x/segments'
const RADAR_ASSET = 'users/x/radar-segments'
const RED_EDGE_ASSET = 'users/x/red-edge-segments'
const CIRRUS_ASSET = 'users/x/cirrus-segments'
const UNMONITORABLE_ASSET = 'users/x/canopy-height-segments'

let root, container, store, retrieve, runtime, openedAlerts

beforeEach(() => {
    fake.assets = {[SEGMENTS_ASSET]: segmentsAsset(VALID_BANDS)}
    fake.segmentRequests = []
    previews.constructed = []
    previews.shown = undefined
    fake.failing = new Set()
    fake.heldMetadata = null
    fake.failingPicker = new Set()
    fake.heldPickerMetadata = null
    fake.versions = {}
    fake.heldVersions = null
    fake.missingVersions = new Set()
    fake.calls = []
    fake.storage = recipeStorage()
    fake.heldLoads = null
    fake.failingLoads = new Set()
    fake.segmentBands = []
    fake.observationBands = []
    fake.graphs = []
    fake.heldObservations = null
    fake.cancelledObservations = []
    fake.heldSegments = null
    fake.cancelledSegments = []
    fake.heldAssetBands = null
    selecting.listener = null
    selecting.charted = []
    compression.held = null
})

afterEach(() => endTest())

describe('a reference that supplies the segments Change Alerts reads', () => {
    it.each([
        ['a Masking over CCDC', ref('masking-ccdc')],
        ['an asset with the segment layout', {type: 'ASSET', id: SEGMENTS_ASSET}]
    ])('authorizes Retrieve and says nothing in REF, for %s', async (_case, selection) => {
        await editor({selection})

        expect(referenceStatus()).toBe(null)
        expect(decision()).toBe('RETRIEVABLE')
    })

    it('uses shared asset metadata and band evidence without reading its producer', async () => {
        await editor({selection: ref('asset-mosaic-1')})

        expect(decision()).toBe('RETRIEVABLE')
        expect(fake.calls.filter(([name]) => name === 'loadRecipe')).toEqual([])
        expect(metadataReads()).toBe(1)
    })
})

describe('a reference that cannot supply them', () => {
    it('marks REF, explains the way to where it stopped, keeps the selection and blocks Retrieve', async () => {
        await editor({selection: ref('masking-mosaic')})

        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE})
        expect(referenceStatus().message).toContain('"way":"MASKING \'Forest mask\' → "')
        expect(referenceStatus().message).toContain('"source":"MOSAIC \'Sentinel 2021\'"')
        expect(sourceProblemsOfState(store.getState(), ALERTS, id => runtime.evidenceOwnerOf(id), Date.now(), key => runtime.heldFor(key)).reference)
            .toBe(referenceStatus().message)
        expect(alertsRecipe().model.reference).toEqual(ref('masking-mosaic'))
        expect(decision()).toBe('BLOCKED')
        expect(retrieve.retrieveOutput.output.diagnostics[0].code).toBe('SOURCE_UNSUITABLE')
    })

    it('is refused the same way when its segments asset lacks the layout, selected directly or behind a recipe', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([['ndvi_rmse', 1]])

        await editor({selection: ref('asset-mosaic-1')})
        const behindRecipe = referenceStatus().message
        await act(async () => root.unmount())
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE, message: behindRecipe})
        expect(decision()).toBe('BLOCKED')
    })
})

describe('a reference the held records already refuse', () => {
    it('is refused with nothing reading it', async () => {
        await editor({selection: ref('masking-mosaic'), owner: false})

        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE})
        expect(decision()).toBe('BLOCKED')
        expect(retrieve.retrieveOutput.output.diagnostics[0].code).toBe('SOURCE_UNSUITABLE')
    })
})

describe('Earth Engine requests that read the reference\'s segments', () => {
    it('are not made while it is unsuitable, and are once a suitable reference is selected', async () => {
        await editor({selection: ref('masking-mosaic'), chart: true})
        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE})
        expect(fake.segmentRequests).toEqual([])
        expect(gate('IMAGE_OUTPUT')).toMatchObject({withdraw: true})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'reference'], ref('masking-ccdc'))))
        await settled()

        await act(async () => actionBuilder('REOPEN_CHART').set(['process.loadedRecipes', ALERTS, 'ui.chartPixel'], {lat: 0, lng: 0}).dispatch())
        expect(fake.segmentRequests).toEqual([ref('masking-ccdc')])
        expect(gate('IMAGE_OUTPUT')).toBe(null)
    })

    it('are held while the reference is being checked, keeping what is drawn, and made once it is known to suit', async () => {
        fake.heldMetadata = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true})

        expect(fake.segmentRequests).toEqual([])
        expect(gate('IMAGE_OUTPUT')).toMatchObject({wait: true, withdraw: false})

        await answerHeldReads()

        expect(fake.segmentRequests).toEqual([expect.objectContaining({type: 'ASSET', id: SEGMENTS_ASSET})])
    })
})

// The monitoring and calibration mosaics are built around the geometry of the reference's segment source: execution
// resolves its provider chain, but slices none of the segments. They show the imagery the alerts monitor, so what Sources
// monitor holds them as it holds the alerts: a measure the segments lack.
describe('Earth Engine requests for the mosaics a period is compared on', () => {
    it('are made over segments without the layout the alerts need', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(measureBands('ndvi'))
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
        expect(gate('COLLECTION_MOSAIC')).toBe(null)
    })

    it('are refused while Sources monitor a measure the segments lack, said in Sources, and made once they monitor one', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, sources: {dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_9']}, band: 'nbr'}})
        expect(sourceProblems().sources).toContain('process.source.segments.measureAbsent')
        expect(gate('COLLECTION_MOSAIC')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true, section: SOURCES_SECTION})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'ndvi')))
        await settled()

        expect(sourceProblems()).toEqual({})
        expect(gate('COLLECTION_MOSAIC')).toBe(null)
    })

    it('are refused over a reference whose chain leads to no segments', async () => {
        await editor({selection: ref('masking-mosaic')})

        expect(gate('COLLECTION_MOSAIC')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
    })
})

describe('Earth Engine requests for alerts shown outside their editor', () => {
    it('are refused where the held records alone refuse the reference', async () => {
        await onAnotherMap({selection: ref('masking-mosaic')})

        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
        expect(previews.constructed).toEqual([])
    })

    it('are refused over a reference only its evidence shows to be unsuitable, and nothing is drawn', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([['ndvi_rmse', 1]])

        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
        expect(previews.constructed).toEqual([])
    })

    it('are held while the layer\'s own watch checks the reference, and made once it is known to suit', async () => {
        fake.heldMetadata = []
        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_PENDING', wait: true})
        expect(previews.constructed).toEqual([])

        await answerHeldReads()

        expect(gate('IMAGE_OUTPUT')).toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })

    it('change none of the alerts\' configuration', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 2, recipe_sources: JSON.stringify(EXPORTED_SOURCES)})
        const before = alertsModel({type: 'ASSET', id: SEGMENTS_ASSET})

        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        expect(alertsRecipe().ui.sourceEvidence.status).toBe('OBSERVED')
        expect(alertsRecipe().model).toEqual(before)
    })
})

// The monitoring and calibration mosaics resolve the reference through its provider chain, and need the measure monitored.
// What the map's area menu says of alerts withheld over their reference: the alerts, the section their reference is
// selected in, and the diagnosis that section gives.
describe('alerts shown on another map while their reference holds them', () => {
    it('say on the layer\'s selector which recipe cannot be rendered, and which of its sections to review', async () => {
        await onAnotherMap({selection: ref('masking-mosaic')})

        expect(previews.constructed).toEqual([])
        expect(errorsOf(LAYER_SELECTOR)).toEqual([expect.stringContaining('map.layerSource.held')])
        expect(errorsOf(LAYER_SELECTOR)[0]).toContain('Alerts')
        expect(errorsOf(LAYER_SELECTOR)[0]).toContain('process.changeAlerts.panel.reference.button')
        expect(errorsOf(LAYER_SELECTOR)[0]).not.toContain('process.source.status')
    })

    it('say so when no reference is selected', async () => {
        await onAnotherMap({selection: {}})

        expect(errorsOf(LAYER_SELECTOR)).toEqual([expect.stringContaining('map.layerSource.held')])
    })

    it('stop saying it, and are drawn, once a suitable reference is selected', async () => {
        await onAnotherMap({selection: ref('masking-mosaic')})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'reference'], ref('masking-ccdc'))))
        await settled()

        expect(errorsOf(LAYER_SELECTOR)).toEqual([])
        expect(previews.constructed).toHaveLength(1)
    })

    it('show the selector busy while the reference is checked, explaining why, and keep it mounted throughout', async () => {
        fake.heldMetadata = []
        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        const selector = field(LAYER_SELECTOR)
        expect(isBusy(LAYER_SELECTOR)).toBe(true)
        expect(explanationOf(LAYER_SELECTOR)).toEqual([expect.stringContaining('map.layerSource.checkingSection')])
        expect(errorsOf(LAYER_SELECTOR)).toEqual([])

        await answerHeldReads()

        expect(isBusy(LAYER_SELECTOR)).toBe(false)
        expect(isChecking(LAYER_SELECTOR)).toBe(false)
        expect(field(LAYER_SELECTOR)).toBe(selector)
    })

    // The mosaics resolve the reference through its provider chain, which an asset selected directly satisfies, and need
    // the measure monitored, which it supplies, not the layout the alerts slice.
    it('say nothing for a product of theirs the requirement does not hold, which is drawn', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(measureBands('ndvi'))
        const MOSAIC = {visualizationType: 'monitoring', mosaicType: 'latest', visParams: {type: 'rgb', bands: ['red', 'green', 'blue']}}

        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layers: [MOSAIC]})

        expect(errorsOf(LAYER_SELECTOR)).toEqual([])
        expect(isBusy(LAYER_SELECTOR)).toBe(false)
        expect(gate('COLLECTION_MOSAIC')).toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })
})

// In the recipe's own map, what holds a layer back is said by the section that holds it, on its fields and toolbar.
describe('alerts shown in their own editor while their reference holds them', () => {
    it('leave the layer\'s selector without the section\'s diagnosis', async () => {
        await editor({selection: ref('masking-mosaic'), layer: true})

        expect(previews.constructed).toEqual([])
        expect(Object.keys(sourceProblems())).toContain('reference')
        expect(errorsOf(LAYER_SELECTOR)).toEqual([])
    })
})

// REF judged as it is edited, in the editor's own panel, before it is applied: by the requirements the reference the
// alerts hold is judged by, and without touching the alerts. What it finds is said on the input the reference is
// selected in.
describe('a reference edited in REF', () => {
    const ASSET = {type: 'ASSET', id: SEGMENTS_ASSET}

    beforeEach(() => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS)
    })

    it('is refused before Apply when it cannot supply segments, said on its input, and the alerts keep their reference', async () => {
        await editor({selection: ASSET, panels: ['reference']})

        await selectRecipe('Forest mask')
        await apply()

        expect(errorsOf(RECIPE_INPUT)).toEqual([expect.stringContaining('process.source.status.notAProducer')])
        expect(applyEnabled()).toBe(false)
        expect(committedReference()).toMatchObject(ASSET)
    })

    it('is applied when it suits, even where the reference the alerts hold does not', async () => {
        await editor({selection: ref('masking-mosaic'), panels: ['reference']})
        expect(errorsOf(RECIPE_INPUT)).toEqual([expect.stringContaining('process.source.status.notAProducer')])

        await selectAsset(SEGMENTS_ASSET)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        await apply()

        expect(committedReference()).toMatchObject(ASSET)
    })

    it('shows itself busy while it is checked, explaining why, and is held back until it is known to suit', async () => {
        await editor({selection: ASSET, panels: ['reference']})
        fake.heldMetadata = []

        await selectAsset(RADAR_ASSET)
        await apply()

        expect(isBusy(ASSET_INPUT)).toBe(true)
        expect(explanationOf(ASSET_INPUT)).toEqual(['process.source.status.checking'])
        expect(committedReference()).toMatchObject(ASSET)
        await answerHeldReads()
        expect(isBusy(ASSET_INPUT)).toBe(false)
        expect(isChecking(ASSET_INPUT)).toBe(false)
        expect(applyEnabled()).toBe(true)
    })

    it.each([
        ['when it cannot be read', 'process.source.status.assetUnavailable', true, () => fake.failing.add(RADAR_ASSET)],
        [
            'when its metadata does not establish the layout', 'process.source.segments.undetermined', false,
            () => fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS.map(([name]) => [name, null]))
        ]
    ])('is held back %s, with that as its error', async (_case, diagnostic, refresh, arrange) => {
        await editor({selection: ASSET, panels: ['reference']})
        arrange()

        await selectAsset(RADAR_ASSET)
        await apply()

        expect(errorsOf(ASSET_INPUT)).toContainEqual(expect.stringContaining(diagnostic))
        expect(offersRefresh(ASSET_INPUT)).toBe(refresh)
        expect(committedReference()).toMatchObject(ASSET)
    })

    // The asset picker reads the asset too, and prefills its date representation from what it reads: the edit changes
    // again while the reference is checked.
    it('settles on the recorded date representation without copying it into the saved reference', async () => {
        await editor({selection: ref('masking-ccdc'), panels: ['reference']})
        fake.heldVersions = []
        fake.heldPickerMetadata = []

        await selectAsset(RADAR_ASSET)
        await answerPickerReads()
        answerVersions()
        await settled()

        expect(isBusy(ASSET_INPUT)).toBe(false)
        expect(isChecking(ASSET_INPUT)).toBe(false)
        await apply()
        expect(committedReference()).toEqual({type: 'ASSET', id: RADAR_ASSET, dateFormat: undefined})
    })

    // As CCDC Slice's source does: what the user configured is kept, not claimed to match the asset.
    it('keeps the date representation configured when the asset chosen declares none', async () => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {})
        await editor({selection: {...ASSET, dateFormat: 2}, panels: ['reference']})

        await selectAsset(RADAR_ASSET)
        await apply()

        expect(committedReference()).toEqual({type: 'ASSET', id: RADAR_ASSET, dateFormat: 2})
    })

    it('takes a zero the asset chosen declares over the one configured', async () => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 0})
        await editor({selection: {...ASSET, dateFormat: 2}, panels: ['reference']})

        await selectAsset(RADAR_ASSET)
        await apply()

        expect(committedReference()).toEqual({type: 'ASSET', id: RADAR_ASSET, dateFormat: 2})
        expect(alertsRecipe().ui.sourceEvidence.processing.fields.dateFormat.value).toBe(0)
    })

    it('leaves the date representation unset, held back and said beside it, where neither the asset chosen nor the panel has one, until one is chosen', async () => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {})
        await editor({selection: ref('masking-ccdc'), panels: ['reference']})

        await chooseReferenceType('asset')
        await selectAsset(RADAR_ASSET)

        expect(applyEnabled()).toBe(false)
        expect(errorsOf(DATE_FORMAT)).toEqual([expect.stringContaining('process.changeAlerts.processing.dateFormatRequired')])
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        expect(committedReference()).toEqual(ref('masking-ccdc'))

        await chooseDateFormat('fractionalYears')
        expect(errorsOf(DATE_FORMAT)).toEqual([])
        await apply()
        expect(committedReference()).toEqual({type: 'ASSET', id: RADAR_ASSET, dateFormat: 1})
    })

    // What the asset chosen records of its processing is judged as the alerts' readiness judges it, over the alerts the
    // draft leaves: said once, beside the asset, and held back until one it can read is chosen.
    it('is refused before Apply where the asset chosen records processing that cannot be read, said once on its input', async () => {
        const READABLE = 'users/x/other-segments'
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, processing: '{broken'})
        fake.assets[READABLE] = segmentsAsset(VALID_BANDS)
        await editor({selection: ASSET, panels: ['reference']})

        await selectAsset(RADAR_ASSET)
        expect(errorsOf(ASSET_INPUT)).toEqual([expect.stringContaining('process.changeAlerts.processing.unreadable')])
        expect(applyEnabled()).toBe(false)

        await selectAsset(READABLE)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        await apply()
        expect(committedReference()).toMatchObject({type: 'ASSET', id: READABLE})
    })

    // What Sources choose is theirs to say: a reference that can be used is applied whatever they leave uncovered.
    it('is applied while Sources leave the period uncovered, which REF does not say', async () => {
        const BEFORE_LANDSAT_9 = {monitoringEnd: '2020-01-01', monitoringDuration: 1, monitoringDurationUnit: 'months', calibrationDuration: 2, calibrationDurationUnit: 'months'}
        await editor({selection: ASSET, panels: ['reference'], date: BEFORE_LANDSAT_9})
        expect(Object.keys(sourceProblems())).toEqual(['sources'])

        await selectAsset(RADAR_ASSET)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        await apply()

        expect(committedReference()).toMatchObject({type: 'ASSET', id: RADAR_ASSET})
        expect(Object.keys(sourceProblems())).toEqual(['sources'])
    })

    it('counts only the reference last chosen, whatever answers late', async () => {
        const LAST = 'users/x/other-segments'
        fake.assets['users/x/scalars'] = segmentsAsset(VALID_BANDS.map(([name]) => [name, 0]))
        fake.assets[LAST] = segmentsAsset(VALID_BANDS)
        await editor({selection: ASSET, panels: ['reference']})
        fake.heldMetadata = []
        await selectAsset('users/x/scalars')
        await selectAsset(LAST)

        await answerHeldReads()
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        await apply()

        expect(committedReference()).toMatchObject({type: 'ASSET', id: LAST})
    })

    it('is let go on Cancel: what answers later reaches neither the panel nor the alerts', async () => {
        await editor({selection: ASSET, panels: ['reference']})
        const evidence = alertsRecipe().ui.sourceEvidence
        fake.heldMetadata = []
        await selectAsset(RADAR_ASSET)

        await cancel()
        await answerHeldReads()

        expect(committedReference()).toMatchObject(ASSET)
        expect(alertsRecipe().ui.sourceEvidence).toBe(evidence)
    })

    it('is refused at Apply once what it was read on has moved, at that very moment', async () => {
        await editor({selection: ASSET, panels: ['reference']})
        await selectAsset(RADAR_ASSET)
        fake.heldMetadata = []

        act(() => {
            replaceCredentials()
            panelButton('button.apply').click()
        })

        expect(committedReference()).toMatchObject(ASSET)
    })

    // The token the edit's evidence was read at is learned after it answered; a token that differs from it is a change.
    it('is refused at Apply once its asset\'s token changes, before the source runtime has reacted to it', async () => {
        await editor({selection: ASSET, panels: ['reference']})
        fake.heldVersions = []
        await selectAsset(RADAR_ASSET)
        answerVersions()
        await settled()
        expect(applyEnabled()).toBe(true)

        act(() => beforeTheRuntimeReacts(
            () => tokenRead(RADAR_ASSET, 'v2'),
            () => panelButton('button.apply').click()
        ))

        expect(committedReference()).toMatchObject(ASSET)
    })

    it('leaves the alerts, their evidence and their drawing as they are until it is applied', async () => {
        await editor({selection: ASSET, panels: ['reference'], layer: true})
        const {model, ui: {sourceEvidence}} = alertsRecipe()
        const drawn = previews.shown

        await selectAsset(RADAR_ASSET)

        expect(alertsRecipe().model).toBe(model)
        expect(alertsRecipe().ui.sourceEvidence).toBe(sourceEvidence)
        expect(previews.shown).toBe(drawn)
        expect(previews.constructed).toEqual([drawn])
    })

    // The configured date representation is part of the selection: evidence read for one is not the other's.
    it('is read again for an unrecorded date fallback edited for the same asset', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {})
        await editor({selection: {...ASSET, dateFormat: 1}, panels: ['reference']})
        const reads = metadataReads()

        await chooseDateFormat('unixTimeMillis')
        expect(metadataReads()).toBe(reads + 1)
        expect(errorsOf(ASSET_INPUT)).toEqual([])

        await chooseDateFormat('fractionalYears')
        expect(metadataReads()).toBe(reads + 1)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
    })

    it.each([
        ['could not be read', 'assetUnavailable', fake => fake.failing],
        ['was found missing', 'assetMissing', fake => fake.missingVersions]
    ])('that %s is read again on Refresh, beside its label, and the reference the alerts hold is not', async (_case, diagnostic, failures) => {
        await editor({selection: ASSET, panels: ['reference']})
        failures(fake).add(RADAR_ASSET)
        await selectAsset(RADAR_ASSET)
        expect(errorsOf(ASSET_INPUT)).toEqual([expect.stringContaining(`process.source.status.${diagnostic}`)])
        const committedReads = metadataReads(SEGMENTS_ASSET)

        failures(fake).delete(RADAR_ASSET)
        await refresh(ASSET_INPUT)

        expect(errorsOf(ASSET_INPUT)).toEqual([])
        expect(metadataReads(SEGMENTS_ASSET)).toBe(committedReads)
        await apply()
        expect(committedReference()).toMatchObject({type: 'ASSET', id: RADAR_ASSET})
    })

    it('whose records could not be read is read again on Refresh, and the reference the alerts hold is not', async () => {
        fake.failingLoads = new Set(['masking-ccdc'])
        await editor({selection: ASSET, panels: ['reference'], unloaded: ['masking-ccdc', 'ccdc-1']})
        await selectRecipe('Masked CCDC')
        expect(errorsOf(RECIPE_INPUT)).toEqual([expect.stringContaining('process.source.status.unavailable')])
        const committedReads = metadataReads(SEGMENTS_ASSET)

        fake.failingLoads.clear()
        storeRecords(['masking-ccdc', 'ccdc-1'])
        await refresh(RECIPE_INPUT)

        expect(errorsOf(RECIPE_INPUT)).toEqual([])
        expect(metadataReads(SEGMENTS_ASSET)).toBe(committedReads)
    })

    // What the input's own constraints and the asset picker say come first; what the requirements say follows.
    it('says the asset picker\'s own error first, for an asset it could not load', async () => {
        await editor({selection: ASSET, panels: ['reference']})
        fake.failingPicker.add(RADAR_ASSET)
        fake.failing.add(RADAR_ASSET)

        await selectAsset(RADAR_ASSET)

        expect(errorsOf(ASSET_INPUT)).toEqual([
            'widget.assetInput.loadError',
            expect.stringContaining('process.source.status.assetUnavailable')
        ])
        expect(applyEnabled()).toBe(false)
    })
})

// The kind of reference is chosen beside its picker. Each kind's picker keeps what was chosen in it while REF is open, and
// only the kind shown is applied.
describe('the kind of a reference chosen in REF', () => {
    it('is a recipe for a reference not yet selected, opening unedited', async () => {
        await editor({selection: {}, panels: ['reference']})

        expect(field(RECIPE_INPUT)).not.toBeNull()
        expect(field(ASSET_INPUT)).toBeNull()
        expect(panelButton('process.sourceType.RECIPE').classList.contains(lookStyles.highlight)).toBe(true)
        expect(panelButton('process.sourceType.ASSET').classList.contains(lookStyles.highlight)).toBe(false)
        expect(panelButton('button.apply')).toBeUndefined()
    })

    it('is the saved one for a selected reference, opening unedited', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 2}, panels: ['reference']})

        expect(field(ASSET_INPUT)).not.toBeNull()
        expect(panelButton('button.apply')).toBeUndefined()
    })

    it('keeps the asset it was saved with, and the date representation saved over the asset\'s, once switched back to', async () => {
        storeRecords(['ccdc-radar', 'ccdc-optical'])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 2}, panels: ['reference'], unloaded: ['ccdc-radar', 'ccdc-optical']})
        await selectRecipe('Optical CCDC')

        await chooseReferenceType('asset')
        await apply()

        expect(committedReference()).toEqual({type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 2})
    })

    it('applies only the kind shown', async () => {
        storeRecords(['ccdc-radar', 'ccdc-optical'])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 2}, panels: ['reference'], unloaded: ['ccdc-radar', 'ccdc-optical']})
        await selectRecipe('Optical CCDC')
        await chooseReferenceType('asset')
        await chooseReferenceType('recipe')

        await apply()

        expect(committedReference()).toEqual(ref('ccdc-optical'))
    })
})

// The reference supplies segments; which of their measures the alerts monitor, and in what data, are settings of Sources,
// judged there and said on the setting to change. A reference no monitoring data Sources offers observes is refused in
// REF; one only other monitoring settings observe is applied, and Sources, marked, says what needs changing.
describe('a reference replaced by one that fits other measures', () => {
    beforeEach(() => {
        fake.assets[RADAR_ASSET] = segmentsAsset(RADAR_BANDS)
    })

    it('is refused in REF where no monitoring data Sources offers observes any of its measures', async () => {
        fake.assets[UNMONITORABLE_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('canopyHeight')])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['reference']})

        await selectAsset(UNMONITORABLE_ASSET)

        expect(errorsOf(ASSET_INPUT)).toEqual([expect.stringContaining('process.source.segments.noMonitorableMeasure')])
        expect(warningsOf(ASSET_INPUT)).toEqual([])
        expect(applyEnabled()).toBe(false)
    })

    // A reference deliberately replaced is not warned of in REF for what Sources will need: Sources says it.
    it('is applied in REF while Sources monitors other data, saying nothing of Sources there', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['reference']})

        await selectAsset(RADAR_ASSET)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        expect(warningsOf(ASSET_INPUT)).toEqual([])
        await apply()

        expect(committedReference()).toMatchObject({type: 'ASSET', id: RADAR_ASSET})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', section: SOURCES_SECTION})
        expect(Object.keys(sourceProblems())).toEqual(['sources'])
    })

    // Its toolbar button is marked, saying which setting to change - as is that setting in Sources (below).
    it('leaves Sources marked, saying to choose a monitoring type that observes one of its measures', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})

        expect(sourceProblems().sources).toContain('process.source.segments.noAvailableMeasure')
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', section: SOURCES_SECTION})
    })

    // The band chosen for other data is no longer offered once the type changes, so none is chosen.
    it('holds Sources\' Apply back while no band is chosen, as a required choice does', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})

        await chooseButton(RADAR_TYPE)

        expect(applyEnabled()).toBe(false)
    })

    it('says to choose other data sets, where others of the type observe one of its measures', async () => {
        fake.assets[RED_EDGE_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('redEdge1')])

        await editor({selection: {type: 'ASSET', id: RED_EDGE_ASSET}, panels: ['sources']})

        expect(sourceProblems().sources).toContain('process.source.segments.noObservedMeasure')
    })

    // Landsat observes cirrus top of atmosphere, and no optical data set does corrected to surface reflectance: other
    // data sets cannot help, the correction set in pre-processing can.
    it('says the same where only the processing the data sets are set to keeps them from observing its measures', async () => {
        fake.assets[CIRRUS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('cirrus')])
        await editor({selection: {type: 'ASSET', id: CIRRUS_ASSET}, panels: ['sources']})
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'cirrus')))
        expect(sourceProblems()).toEqual({})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'options', 'corrections'], ['SR'])))

        expect(sourceProblems().sources).toContain('process.source.segments.noObservedMeasure')
    })

    it('is repaired in Sources by a type and band that observe it, judged from its evidence, and then needs no attention', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})
        const reads = metadataReads()
        expect(Object.keys(sourceProblems())).toEqual(['sources'])
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', section: SOURCES_SECTION})
        expect(referenceStatus()).toBe(null)

        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')
        await apply()

        expect(metadataReads()).toBe(reads)
        expect(alertsRecipe().model.sources).toMatchObject({dataSetType: 'RADAR', band: 'VV'})
        expect(sourceProblems()).toEqual({})
        expect(referenceStatus()).toBe(null)
        expect(gate('IMAGE_OUTPUT')).toBe(null)
    })
})

// Each window the alerts compare runs back by its duration from where the next begins: one that does not last leaves it
// no day to observe. Dates refuses it; a period saved so is said on Dates, which holds the alerts and their mosaics.
describe('the durations of the windows the alerts compare', () => {
    it.each([['monitoring', 0], ['calibration', 1]])('refuse a %s window that does not last in Dates, until it does', async (_window, index) => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['date']})
        const duration = durationInputs()[index]

        await act(async () => type(duration, '0'))
        expect(applyEnabled()).toBe(false)

        await act(async () => type(duration, '3'))
        expect(applyEnabled()).toBe(true)
    })

    it.each(['monitoring', 'calibration'])('mark Dates for a saved %s window that does not last, holding the alerts and their mosaics', async window => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'date', `${window}Duration`], 0)))
        await settled()

        expect(sourceProblems()).toEqual({date: expect.stringContaining(`process.changeAlerts.panel.date.form.${window}.duration.positive`)})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({withdraw: true, section: DATE_SECTION})
        expect(mosaicGate()).toMatchObject({withdraw: true, section: DATE_SECTION})
    })
})

// The data sets Sources choose are judged under the correction the reference's processing records, which the imagery is
// read with, not the one the alerts saved. Calibration December 2011 to February 2012 and monitoring March and April 2012
// below: Landsat 4-5's surface reflectance covers both, its top of atmosphere, ending on 8 November 2011, neither.
describe('Sources\' data sets, judged under the correction the reference records', () => {
    const EARLY_2012 = {
        monitoringEnd: '2012-05-01', monitoringDuration: 2, monitoringDurationUnit: 'months',
        calibrationDuration: 3, calibrationDurationUnit: 'months'
    }
    const over = (dataSets, band = 'ndvi') => ({dataSetType: 'OPTICAL', dataSets: {LANDSAT: dataSets}, band})
    const windowLabel = (window, period) => `process.changeAlerts.panel.sources.form.dataSets.window.${window} ${JSON.stringify({period})}`
    const UNCOVERED = `process.source.dataSets.noWindowOverlap ${JSON.stringify({
        windows: [windowLabel('calibration', '01 Dec 2011 – 29 Feb 2012'), windowLabel('monitoring', '01 Mar 2012 – 30 Apr 2012')].join(', ')
    })}`
    const recording = surfaceReflectance => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, surfaceReflectance})
    }
    const alertsOver = ({saved, panels, dataSets = ['LANDSAT_TM'], initialized, layer}) => editor({
        selection: {type: 'ASSET', id: SEGMENTS_ASSET}, options: {corrections: saved}, sources: over(dataSets), date: EARLY_2012, panels, initialized, layer
    })

    it('hold nothing over Landsat 4-5 saved top of atmosphere where the reference records SR, drawing their mosaic', async () => {
        recording(true)
        await alertsOver({saved: [], layer: MOSAIC_LAYER})

        expect(sourceProblems()).toEqual({})
        expect(gate('IMAGE_OUTPUT')).toBe(null)
        expect(mosaicGate()).toBe(null)
        expect(previews.constructed).toHaveLength(1)
    })

    it('hold the alerts and their mosaics over Landsat 4-5 saved with SR where the reference records top of atmosphere, saying so in Sources', async () => {
        recording(false)
        await alertsOver({saved: ['SR'], layer: MOSAIC_LAYER})

        expect(sourceProblems()).toEqual({sources: UNCOVERED})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({withdraw: true, section: SOURCES_SECTION})
        expect(mosaicGate()).toMatchObject({withdraw: true, section: SOURCES_SECTION})
        expect(previews.constructed).toEqual([])
    })

    it('decide nothing while readiness reads the reference\'s segments, holding the alerts until it has', async () => {
        recording(false)
        fake.heldAssetBands = []
        await alertsOver({saved: ['SR']})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({wait: true})
        expect(sourceProblems().sources).toBeUndefined()

        const held = fake.heldAssetBands
        fake.heldAssetBands = null
        await act(async () => held.forEach(answer => answer()))
        await settled()

        expect(gate('IMAGE_OUTPUT')).toMatchObject({withdraw: true, section: SOURCES_SECTION})
        expect(sourceProblems()).toEqual({sources: UNCOVERED})
    })

    it('refuse a draft removing Landsat 7, which alone covers both windows as the reference reads them, saying so beside the data sets', async () => {
        recording(false)
        await alertsOver({saved: ['SR'], dataSets: ['LANDSAT_TM', 'LANDSAT_7'], panels: ['sources']})
        expect(errorsOf(DATA_SETS)).toEqual([])

        await chooseButton('sources.dataSets.LANDSAT_7.label')
        expect(errorsOf(DATA_SETS)).toEqual([UNCOVERED])
        expect(applyEnabled()).toBe(false)

        await chooseButton('sources.dataSets.LANDSAT_7.label')
        expect(errorsOf(DATA_SETS)).toEqual([])
    })

    it('say so beside the data sets kept, and apply Landsat 7 in their place, which releases what they held', async () => {
        recording(false)
        await alertsOver({saved: ['SR'], panels: ['sources']})
        expect(errorsOf(DATA_SETS)).toEqual([UNCOVERED])

        await chooseButton('sources.dataSets.LANDSAT_7.label')
        await chooseButton('sources.dataSets.LANDSAT_TM.label')
        expect(errorsOf(DATA_SETS)).toEqual([])
        await apply()

        expect(alertsRecipe().model.sources.dataSets).toEqual({LANDSAT: ['LANDSAT_7']})
        expect(sourceProblems()).toEqual({})
        expect(gate('IMAGE_OUTPUT')).toBe(null)
    })

    it.each([
        ['SR', true, [], false],
        ['top of atmosphere', false, ['SR'], true]
    ])('offer Landsat 4-5 anew as the reference\'s %s allows, whatever the alerts saved', async (_correction, recorded, saved, disabled) => {
        recording(recorded)
        await alertsOver({saved, dataSets: ['LANDSAT_7'], panels: ['sources']})

        expect(panelButton('sources.dataSets.LANDSAT_TM.label').disabled).toBe(disabled)
    })

    it.each([
        ['records SR', true, {LANDSAT: ['LANDSAT_7', 'LANDSAT_TM']}],
        ['records top of atmosphere', false, {LANDSAT: ['LANDSAT_7']}]
    ])('propose for a new recipe the data sets that may contribute under the correction the reference %s', async (_case, recorded, proposed) => {
        recording(recorded)
        await alertsOver({saved: recorded ? [] : ['SR'], initialized: false})
        const {dataSets: _dataSets, ...sources} = alertsRecipe().model.sources

        expect(initialSectionModel(alertsRecipe(), 'sources', sources).dataSets).toEqual(proposed)
    })

    it('propose, while the reference\'s processing is read, what either correction allows', async () => {
        recording(false)
        fake.heldMetadata = []
        await alertsOver({saved: ['SR'], initialized: false})
        const {dataSets: _dataSets, ...sources} = alertsRecipe().model.sources

        expect(initialSectionModel(alertsRecipe(), 'sources', sources).dataSets).toEqual({LANDSAT: ['LANDSAT_7', 'LANDSAT_TM']})
    })
})

// What Sources' draft monitors, judged against the reference's segments as Apply is: said beside the setting each finding
// asks to change - the type of data, or its data sets - following the draft and clearing once it is repaired. Pending
// or unreadable evidence about the reference is REF's to say.
describe('Sources\' settings, judged against the reference\'s segments', () => {
    beforeEach(() => {
        fake.assets[RADAR_ASSET] = segmentsAsset(RADAR_BANDS)
        fake.assets[RED_EDGE_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('redEdge1')])
    })

    it('say on the type of data, opening unedited, that it observes none of the reference\'s measures', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})

        expect(errorsOf(DATA_SET_TYPE)).toEqual([expect.stringContaining('process.source.segments.noAvailableMeasure')])
        expect(errorsOf(DATA_SETS)).toEqual([])
        expect(errorsOf(BAND)).toEqual([])
        expect(alertsRecipe().model.sources).toEqual(alertsModel().sources)
    })

    it('say on the data sets where others of the type observe one of its measures', async () => {
        await editor({selection: {type: 'ASSET', id: RED_EDGE_ASSET}, panels: ['sources']})

        expect(errorsOf(DATA_SETS)).toEqual([expect.stringContaining('process.source.segments.noObservedMeasure')])
        expect(errorsOf(DATA_SET_TYPE)).toEqual([])
        expect(errorsOf(BAND)).toEqual([])
    })

    it('say nothing once the draft takes a type that observes them, leaving what is applied marked and held', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})

        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')

        expect(errorsOf(DATA_SET_TYPE)).toEqual([])
        expect(errorsOf(BAND)).toEqual([])
        expect(applyEnabled()).toBe(true)
        expect(sourceProblems().sources).toContain('process.source.segments.noAvailableMeasure')
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', section: SOURCES_SECTION})
    })

    it('are left as applied when the repair is cancelled: marked, held, and said again on reopening', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})
        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')

        await cancel()

        expect(alertsRecipe().model.sources).toEqual(alertsModel().sources)
        expect(sourceProblems().sources).toContain('process.source.segments.noAvailableMeasure')
        expect(gate('IMAGE_OUTPUT')).toMatchObject({code: 'SOURCE_UNSUITABLE', section: SOURCES_SECTION})
        await reopen('sources')
        expect(errorsOf(DATA_SET_TYPE)).toEqual([expect.stringContaining('process.source.segments.noAvailableMeasure')])
    })

    it('say nothing, and hold nothing, once the repair is applied', async () => {
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})
        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')

        await apply()

        expect(alertsRecipe().model.sources).toMatchObject({dataSetType: 'RADAR', band: 'VV'})
        expect(sourceProblems()).toEqual({})
        expect(gate('IMAGE_OUTPUT')).toBe(null)
        await reopen('sources')
        expect(errorsOf(DATA_SET_TYPE)).toEqual([])
    })

    it('say on the band, opening unedited, that the reference has no segments for it, until the draft takes one it has', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('nbr')])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['sources']})

        expect(errorsOf(BAND)).toEqual([expect.stringContaining('process.source.segments.measureAbsent')])
        expect(errorsOf(DATA_SET_TYPE)).toEqual([])
        expect(errorsOf(DATA_SETS)).toEqual([])
        expect(alertsRecipe().model.sources).toEqual(alertsModel().sources)

        await chooseButton('nbr')
        expect(errorsOf(BAND)).toEqual([])
    })

    it.each([
        ['while the reference is being checked', () => fake.heldMetadata = []],
        ['when the reference could not be read', () => fake.failing.add(RADAR_ASSET)]
    ])('say nothing on any setting %s, nor mark Sources', async (_case, evidence) => {
        evidence()

        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['sources']})

        expect([DATA_SET_TYPE, DATA_SETS, BAND].map(errorsOf)).toEqual([[], [], []])
        expect(sourceProblems().sources).toBeUndefined()
    })

    // Landsat observes cirrus top of atmosphere only.
    it('say on the band that the data, as processed, does not observe it', async () => {
        fake.assets[CIRRUS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('cirrus'), ...measureBands('ndvi')])
        await editor({selection: {type: 'ASSET', id: CIRRUS_ASSET}, panels: ['sources']})
        await act(async () => panelButton('button.close').click())
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'cirrus')))
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'options', 'corrections'], ['SR'])))

        await reopen('sources')

        expect(errorsOf(BAND)).toEqual([expect.stringContaining('process.source.segments.measureUnobserved')])
        expect(errorsOf(DATA_SETS)).toEqual([])
    })
})

// Change Alerts monitors a band of its imagery, and uses no Classification (type/changeAlerts.js). A band saved monitored
// that a Classification computes stays shown as saved, said on the band as one Change Alerts cannot monitor, until a band
// of the imagery is chosen.
describe('a band saved monitored that a Classification computes', () => {
    it('says on the band, opening unedited, that it cannot be monitored, until a band of the imagery is chosen', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('regression'), ...measureBands('ndvi')])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['sources']})
        await act(async () => panelButton('button.close').click())
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'regression')))
        const saved = alertsRecipe().model.sources

        await reopen('sources')

        expect(errorsOf(BAND)).toEqual([expect.stringContaining('process.source.segments.measureClassified')])
        expect(panelButton('button.apply')).toBeUndefined()
        expect(panelButton('regression')?.classList.contains(lookStyles.highlight)).toBe(true)
        expect(alertsRecipe().model.sources).toEqual(saved)

        await chooseButton('ndvi')
        expect(errorsOf(BAND)).toEqual([])
        await apply()
        expect(alertsRecipe().model.sources.band).toBe('ndvi')
    })
})

// The segment chart plots more of each segment than the alerts read. What it cannot plot gates the chart, and is said
// in REF as a warning beside - never instead of - what the alerts need.
describe('a reference the alerts can use but a segment chart cannot plot', () => {
    it('is accepted, with the chart\'s problem a warning in REF, and gates the chart alone', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(SLICEABLE_ONLY_BANDS, {})

        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 1}, panels: ['reference']})

        expect(errorsOf(ASSET_INPUT)).toEqual([])
        expect(warningsOf(ASSET_INPUT)).toEqual([expect.stringContaining('process.source.operation.PIXEL_SEGMENTS')])
        expect(sourceProblems()).toEqual({})
        expect(gate('IMAGE_OUTPUT')).toBe(null)
        expect(gate('COLLECTION_MOSAIC')).toBe(null)
        expect(gate('PIXEL_SEGMENTS')).toMatchObject({code: 'SOURCE_UNSUITABLE'})
        await chooseDateFormat('unixTimeMillis')
        expect(applyEnabled()).toBe(true)
    })

    // One indicator: the refusal, said in one sentence; what the chart lacks waits until the reference is usable.
    it('says only the refusal of a reference with one malformed segment band, in one sentence naming the layout', async () => {
        fake.assets['users/x/scalar-beside'] = segmentsAsset([...SLICEABLE_ONLY_BANDS, ['ndvi_intercept', 0]])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['reference']})

        await selectAsset('users/x/scalar-beside')
        await apply()

        expect(errorsOf(ASSET_INPUT)).toEqual([expect.stringContaining('process.source.segments.incompatible')])
        expect(warningsOf(ASSET_INPUT)).toEqual([])
        expect(committedReference()).toMatchObject({type: 'ASSET', id: SEGMENTS_ASSET})
    })

    it('says in one sentence that an asset holding no CCDC segment band cannot be the reference', async () => {
        fake.assets['users/x/classes'] = segmentsAsset([['class', 0], ['class_probability', 0]])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['reference']})

        await selectAsset('users/x/classes')

        expect(errorsOf(ASSET_INPUT)).toEqual(['process.source.segments.notSegments'])
        expect(warningsOf(ASSET_INPUT)).toEqual([])
    })
})

describe('the band a segment chart plots', () => {
    it('is replaced by one it can plot once the one charted can no longer be, which is not requested again', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('ndvi'), ...measureBands('nbr')])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true})
        expect(fake.segmentBands.at(-1)).toBe('ndvi')
        fake.segmentBands = []
        fake.observationBands = []

        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ['ndvi_coefs', 2], ['ndvi_rmse', 1], ...measureBands('nbr')])
        await act(async () => replaceCredentials())
        await settled()

        expect(fake.segmentBands).toEqual(['nbr'])
        expect(fake.observationBands).toEqual(['nbr'])
    })

    // Charted for NDVI over optical monitoring, then read again to have segments for VV alone.
    it('settles as having none to chart once no band it can plot is observed, letting go of what it read', async () => {
        fake.heldObservations = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true})
        expect(fake.graphs.at(-1)).toMatchObject({band: 'ndvi'})
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('VV')])
        fake.graphs = []

        await act(async () => replaceCredentials())
        await settled()

        expect(fake.cancelledObservations).toEqual(['ndvi'])
        expect(fake.graphs.filter(({band}) => !band)).toEqual([])
        expect(alertsRecipe().ui.chartPixel).toBe(null)
        fake.graphs = []
        await act(async () => fake.heldObservations.forEach(answer => answer()))
        expect(fake.graphs).toEqual([])
    })

    it('charts again once a band it can plot is observed again', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true})
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('VV')])
        await act(async () => replaceCredentials())
        await settled()
        fake.segmentBands = []

        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS)
        await act(async () => replaceCredentials())
        await settled()

        expect(alertsRecipe().ui.chartPixel).toBe(null)
        await act(async () => actionBuilder('REOPEN_CHART').set(['process.loadedRecipes', ALERTS, 'ui.chartPixel'], {lat: 0, lng: 0}).dispatch())
        expect(fake.segmentBands).toEqual(['ndvi'])
        expect(fake.graphs.at(-1)).toMatchObject({band: 'ndvi'})
        expect(chartText()).not.toContain('process.ccdc.chartPixel.noChartableBand')
    })
})

describe('the chart and Retrieve actions', () => {
    it('cannot be opened while the reference is being checked, and can once it is known to suit', async () => {
        fake.heldMetadata = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        expect(await opens('chart')).toBe(false)
        expect(await opens('retrieve')).toBe(false)

        await answerHeldReads()

        expect(await opens('chart')).toBe(true)
        expect(await opens('retrieve')).toBe(true)
    })

    it('cannot be reached from the keyboard while the reference is being checked, and can once it is known to suit', async () => {
        fake.heldMetadata = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        expect(reachesByKeyboard('chart')).toBe(false)
        expect(reachesByKeyboard('retrieve')).toBe(false)

        await answerHeldReads()

        expect(reachesByKeyboard('chart')).toBe(true)
        expect(reachesByKeyboard('retrieve')).toBe(true)
    })

    it('let go of a pixel being chosen for the chart once the chart can no longer be opened', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})
        await opens('chart')

        fake.heldMetadata = []
        await act(async () => replaceCredentials())
        await settled()
        await clickMap()

        expect(selecting.charted).toEqual([])
    })

    it('offer no coordinates for a long press held past the moment the chart can no longer be opened', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})
        vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
        try {
            startTouchPress('chart')

            fake.heldMetadata = []
            await act(async () => replaceCredentials())
            await settled()
            act(() => vi.advanceTimersByTime(LONG_PRESS_MS))

            expect(offersCoordinates()).toBe(false)
        } finally {
            vi.useRealTimers()
        }
    })

    it('cannot be opened over a reference that cannot supply segments, and can once a suitable one is selected', async () => {
        await editor({selection: ref('masking-mosaic'), actions: true})

        expect(await opens('chart')).toBe(false)
        expect(await opens('retrieve')).toBe(false)

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'reference'], ref('masking-ccdc'))))
        await settled()

        expect(await opens('chart')).toBe(true)
        expect(await opens('retrieve')).toBe(true)
    })

    it('hold back only the chart over segments the alerts can use but a chart cannot plot', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(SLICEABLE_ONLY_BANDS)

        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        expect(await opens('chart')).toBe(false)
        expect(await opens('retrieve')).toBe(true)
    })

    it('hold back Retrieve and the chart while Sources monitors a measure the reference lacks', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'nbr')))
        await settled()

        expect(await opens('retrieve')).toBe(false)
        expect(await opens('chart')).toBe(false)
    })

    // NDVI the alerts monitor, but only VV, which optical monitoring does not observe, plotted.
    it('hold back the chart while the monitoring data observes no measure it can plot, until one is', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ['ndvi_coefs', 2], ['ndvi_rmse', 1], ...measureBands('VV')])
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        expect(await opens('chart')).toBe(false)
        expect(await opens('retrieve')).toBe(true)

        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS)
        await act(async () => replaceCredentials())
        await settled()

        expect(await opens('chart')).toBe(true)
    })
})

describe('S6 configured monitoring choices', () => {
    it('keeps an invalid draft isolated, refuses Enter and direct submission, and leaves Cancel available', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['sources'], actions: true})
        const saved = alertsRecipe().model
        await chooseButton(RADAR_TYPE)
        expect(applyEnabled()).toBe(false)
        expect(errorsOf(DATA_SET_TYPE)).toEqual([expect.stringContaining('process.source.segments.noAvailableMeasure')])
        expect(buttonNamed(field(BAND), 'ndvi')?.classList.contains(lookStyles.highlight)).toBe(true)
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true})))
        await act(async () => field(BAND).closest('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})))
        expect(alertsRecipe().model).toBe(saved)
        expect(actionButton('chart').disabled).toBe(false)
        expect(actionButton('retrieve').disabled).toBe(false)
        expect(panelButton('button.cancel').disabled).toBe(false)
        await cancel()
        expect(alertsRecipe().model).toBe(saved)
    })

    it('clears an asset-band finding after refresh without editing Sources and charts the configured band on reopening', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true, chartBand: '', actions: true, panels: ['sources'],
            sources: {...alertsModel().sources, band: 'nbr'}})
        const saved = alertsRecipe().model
        expect(alertsRecipe().ui.chartPixel).toBe(null)
        expect(errorsOf(BAND)).toEqual([expect.stringContaining('process.source.segments.measureAbsent')])
        expect(fake.segmentBands).toEqual([])
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...SEGMENT_BANDS, ...measureBands('ndvi'), ...measureBands('nbr')])
        await act(async () => runtime.refreshOutput({recipeId: ALERTS, product: {name: 'IMAGE_OUTPUT'}}))
        await settled()
        expect(alertsRecipe().model).toBe(saved)
        expect(errorsOf(BAND)).toEqual([])
        expect(sourceProblems()).toEqual({})
        expect(buttonNamed(field(BAND), 'nbr')?.classList.contains(lookStyles.highlight)).toBe(true)
        expect(panelButton('button.apply')).toBeUndefined()
        expect(actionButton('chart').disabled).toBe(false)
        await act(async () => actionBuilder('REOPEN_CHART').set(['process.loadedRecipes', ALERTS, 'ui.chartPixel'], {lat: 1, lng: 2}).dispatch())
        expect(fake.segmentBands).toEqual(['nbr'])
        expect(fake.observationBands).toEqual(['nbr'])
    })

    it('keeps a valid chart independent of an unrelated image-only requirement', async () => {
        const original = registry.CHANGE_ALERTS.sourceRequirements
        registry.CHANGE_ALERTS.sourceRequirements = [...original, {
            id: 'EXPORT_ONLY_TEST', section: {id: 'retrieve', label: 'retrieve'}, operations: ['IMAGE_OUTPUT'],
            localFacts: () => [{id: 'destination'}],
            requirement: {id: 'EXPORT_ONLY_TEST', evaluate: () => ({status: 'UNSUPPORTED', diagnostic: {code: 'EXPORT_ONLY_TEST'}}),
                describe: () => ({message: 'Repair the export destination', details: []})}
        }]
        try {
            await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true, chart: true})
            expect(actionButton('retrieve').disabled).toBe(true)
            expect(actionButton('chart').disabled).toBe(false)
            expect(fake.segmentBands).toEqual(['ndvi'])
            expect(fake.observationBands).toEqual(['ndvi'])
        } finally {
            registry.CHANGE_ALERTS.sourceRequirements = original
        }
    })

    it('keeps a missing native monitoring band selected on opening, unedited and explained', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['sources'], actions: true,
            sources: {...alertsModel().sources, band: 'nbr'}})
        const saved = alertsRecipe().model.sources
        expect(buttonNamed(field(BAND), 'nbr')?.classList.contains(lookStyles.highlight)).toBe(true)
        expect(errorsOf(BAND)).toEqual([expect.stringContaining('process.source.segments.measureAbsent')])
        expect(panelButton('button.apply')).toBeUndefined()
        expect(panelButton('button.close')).toBeDefined()
        expect(actionButton('chart').disabled).toBe(true)
        expect(actionButton('retrieve').disabled).toBe(true)
        expect(alertsRecipe().model.sources).toBe(saved)
    })

    it('withdraws both chart streams after an Optical-to-Radar producer update, keeps the saved choice, and repairs through Sources Apply', async () => {
        fake.heldSegments = []
        fake.heldObservations = []
        await editor({selection: ref('ccdc-optical'), chart: true, actions: true, panels: ['sources'],
            sources: {...alertsModel().sources, band: 'nbr'}})
        const saved = alertsRecipe().model.sources
        expect(actionButton('chart').disabled).toBe(false)
        expect(fake.segmentBands).toEqual(['ndvi'])
        await editRecord('ccdc-optical', {sources: {dataSets: {SENTINEL_1: ['SENTINEL_1']}}})
        expect(sourceProblems().sources).toContain('process.source.segments.noAvailableMeasure')
        expect(sourceProblems().reference).toBeUndefined()
        expect(alertsRecipe().ui.chartPixel).toBe(null)
        expect(actionButton('chart').disabled).toBe(true)
        expect(actionButton('retrieve').disabled).toBe(true)
        expect(fake.cancelledSegments).toEqual(['ndvi'])
        expect(fake.cancelledObservations).toEqual(['ndvi'])
        expect(buttonNamed(field(BAND), 'nbr')?.classList.contains(lookStyles.highlight)).toBe(true)
        fake.graphs = []
        await act(async () => [...fake.heldSegments, ...fake.heldObservations].forEach(answer => answer()))
        expect(fake.graphs).toEqual([])

        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')
        expect(errorsOf(BAND)).toEqual([])
        expect(applyEnabled()).toBe(true)
        expect(alertsRecipe().model.sources).toBe(saved)
        expect(actionButton('chart').disabled).toBe(true)
        await cancel()
        expect(alertsRecipe().model.sources).toBe(saved)
        expect(actionButton('chart').disabled).toBe(true)
        await reopen('sources')
        await chooseButton(RADAR_TYPE)
        await chooseButton('VV')
        await apply()
        expect(alertsRecipe().model.sources).toMatchObject({band: 'VV', dataSetType: 'RADAR'})
        expect(sourceProblems()).toEqual({})
        expect(actionButton('chart').disabled).toBe(false)
        expect(actionButton('retrieve').disabled).toBe(false)
        expect(alertsRecipe().ui.chartPixel).toBe(null)
        fake.heldSegments = null
        fake.heldObservations = null
        await act(async () => actionBuilder('REOPEN_CHART').set(['process.loadedRecipes', ALERTS, 'ui.chartPixel'], {lat: 1, lng: 2}).dispatch())
        expect(fake.segmentBands.at(-1)).toBe('VV')
        expect(fake.observationBands.at(-1)).toBe('VV')
        expect(fake.graphs.at(-1)).toMatchObject({band: 'VV'})
    })
})

describe('a reference whose selected Classification cannot classify its collection', () => {
    it('marks REF, holds the layer, Retrieve and chart, then recovers when the Classification has one input', async () => {
        await editor({selection: ref('ccdc-optical'), records: classifiedReference(true), layer: true, actions: true})
        expect(decision()).not.toBe('RETRIEVABLE')
        expect(previews.constructed).toEqual([])
        expect(actionButton('retrieve').disabled).toBe(true)
        expect(actionButton('chart').disabled).toBe(true)
        expect(sourceProblems().reference).toContain('multipleClassifierInputsUpstream')
        expect(sourceProblems().reference).toContain('Optical CCDC')
        expect(sourceProblems().reference).toContain('Classification provider')
        expect(sourceProblems().sources).toBeUndefined()
        expect(fake.segmentRequests).toEqual([])
        expect(fake.observationBands).toEqual([])

        await editRecord('classification-provider', {inputImagery: {images: [CLASSIFIER_INPUT]}})
        expect(sourceProblems().reference).toBeUndefined()
        expect(decision()).toBe('RETRIEVABLE')
        expect(previews.constructed).toHaveLength(1)
        expect(actionButton('retrieve').disabled).toBe(false)
        expect(actionButton('chart').disabled).toBe(false)
    })

    it.each([
        ['alert image', true, 'multiple inputs', {inputImagery: {images: [CLASSIFIER_INPUT, {...CLASSIFIER_INPUT, imageId: 'i-2'}]}}, 'multipleClassifierInputsUpstream'],
        ['period mosaic', {visualizationType: 'monitoring', mosaicType: 'latest', visParams: {type: 'rgb', bands: ['red', 'green', 'blue']}}, 'missing training', {trainingData: {dataSets: []}}, 'recipeBlockedBy']
    ])('withdraws the displayed %s and an open chart on upstream failure, and offers them after repair', async (_product, layer, _failure, broken, message) => {
        const trainingData = {dataSets: [{dataSetId: 'points', type: 'COLLECTED', referenceData: [{x: 0, y: 0, class: 1}, {x: 1, y: 1, class: 2}]}]}
        const records = classifiedReference(false).map(record => record.id === 'classification-provider'
            ? {...record, model: {...record.model, classifier: {type: 'RANDOM_FOREST'}, trainingData}} : record)
        fake.heldSegments = []
        fake.heldObservations = []
        await editor({selection: ref('ccdc-optical'), records, layer, chart: true, actions: true})
        expect(alertsRecipe().ui.chartPixel).not.toBe(null)
        expect(previews.constructed).toHaveLength(1)
        const applied = alertsRecipe().model
        await editRecord('classification-provider', broken)
        expect(alertsRecipe().ui.chartPixel).toBe(null)
        expect(fake.cancelledSegments).toEqual(['ndvi'])
        expect(fake.cancelledObservations).toEqual(['ndvi'])
        expect(previews.shown).toBe(null)
        expect(actionButton('retrieve').disabled).toBe(true)
        expect(actionButton('chart').disabled).toBe(true)
        expect(sourceProblems().reference).toContain(message)
        expect(sourceProblems().sources).toBeUndefined()
        expect(alertsRecipe().model).toBe(applied)
        await editRecord('classification-provider', {inputImagery: {images: [CLASSIFIER_INPUT]}, trainingData})
        expect(sourceProblems().reference).toBeUndefined()
        expect(decision()).toBe('RETRIEVABLE')
        expect(actionButton('chart').disabled).toBe(false)
        expect(previews.constructed).toHaveLength(2)
        expect(alertsRecipe().ui.chartPixel).toBe(null)
    })

    it('holds Apply, Enter and direct submission for a broken draft, then permits a usable replacement without reseeding', async () => {
        await editor({selection: ref('masking-ccdc'), records: classifiedReference(true), panels: ['reference']})
        const applied = alertsRecipe().model
        await selectRecipe('Optical CCDC')
        expect(applyEnabled()).toBe(false)
        expect(panelButton('button.cancel').disabled).toBe(false)
        await apply()
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
        await act(async () => container.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})))
        expect(alertsRecipe().model).toBe(applied)
        await selectRecipe('CCDC')
        expect(applyEnabled()).toBe(true)
        await apply()
        expect(committedReference()).toEqual(ref('ccdc-1'))
        expect(alertsRecipe().model.sources).toBe(applied.sources)
        expect(alertsRecipe().model.options).toBe(applied.options)
    })

    it('rechecks an upstream finding at submission before the runtime and form have rendered it', async () => {
        await editor({selection: ref('masking-ccdc'), records: classifiedReference(false), panels: ['reference']})
        await selectRecipe('Optical CCDC')
        const applied = alertsRecipe().model
        expect(applyEnabled()).toBe(true)
        act(() => beforeTheRuntimeReacts(
            () => store.dispatch(set(['process', 'loadedRecipes', 'classification-provider', 'model', 'inputImagery', 'images'],
                [CLASSIFIER_INPUT, {...CLASSIFIER_INPUT, imageId: 'i-2'}])),
            () => container.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true}))
        ))
        expect(alertsRecipe().model).toBe(applied)
        await settled()
        expect(applyEnabled()).toBe(false)
        await editRecord('classification-provider', {inputImagery: {images: [CLASSIFIER_INPUT]}})
        expect(applyEnabled()).toBe(true)
        await apply()
        expect(committedReference()).toEqual(ref('ccdc-optical'))
    })

    it('explains the reference in REF, follows a healthy draft replacement and preserves the applied warning on Cancel', async () => {
        await editor({selection: ref('ccdc-optical'), records: classifiedReference(true), panels: ['reference']})
        const applied = alertsRecipe().model
        expect(errorsOf(RECIPE_INPUT).join(' ')).toContain('multipleClassifierInputsUpstream')
        expect(panelButton('button.apply')).toBeUndefined()
        await selectRecipe('Radar CCDC')
        expect(errorsOf(RECIPE_INPUT)).toEqual([])
        await cancel()
        expect(alertsRecipe().model).toBe(applied)
        expect(sourceProblems().reference).toContain('multipleClassifierInputsUpstream')
    })
})

// /ccdc/loadSegments builds a recipe reference as that recipe's own image, over its own AOI (PIXEL_SEGMENTS of
// CHANGE_ALERTS), so the segment chart is held to what running it needs - the reference's own requirements and those of
// what it builds - beside what its segments need, and never to the alerts' own configuration. A Masking needs its mask.
describe('the segment chart over a reference recipe built as its own image', () => {
    it('is closed once the reference can no longer run, letting go of its request, and offered again once it can', async () => {
        fake.heldSegments = []
        await editor({selection: ref('masking-ccdc'), chart: true, actions: true})
        expect(fake.segmentBands).toEqual(['ndvi'])

        await editRecord('masking-ccdc', {imageMask: null})

        expect(alertsRecipe().ui.chartPixel).toBe(null)
        expect(fake.cancelledSegments).toEqual(['ndvi'])
        await answerHeldSegments()
        expect(fake.graphs.filter(({segments}) => segments)).toEqual([])
        expect(await opens('chart')).toBe(false)

        await editRecord('masking-ccdc', {imageMask: ref('mosaic-1')})

        expect(await opens('chart')).toBe(true)
        expect(fake.calls.filter(([name, id]) => name === 'bands' && id !== 'ccdc-1')).toEqual([])
    })

    it('lets go of its request while what the reference builds is read, and requests once it can run', async () => {
        fake.heldSegments = []
        fake.storage.store({id: 'mosaic-2', name: 'Sentinel 2022', type: 'MOSAIC', model: {}, revision: 1})
        await editor({selection: ref('masking-ccdc'), chart: true})
        fake.heldLoads = []

        await editRecord('masking-ccdc', {imageMask: ref('mosaic-2')})

        expect(fake.cancelledSegments).toEqual(['ndvi'])
        expect(fake.segmentRequests).toEqual([ref('masking-ccdc')])
        await answerHeldLoads()
        expect(fake.segmentRequests).toEqual([ref('masking-ccdc'), ref('masking-ccdc')])
    })

    // A CCDC parameter changes the segments, not the bands they are described by.
    it('reads again once what the reference builds changes, though nothing it describes does, letting go of what it read', async () => {
        fake.heldSegments = []
        await editor({selection: ref('masking-ccdc'), chart: true})

        await editRecord('ccdc-1', {ccdcOptions: {dateFormat: 1, minObservations: 8}})

        expect(fake.cancelledSegments).toEqual(['ndvi'])
        expect(fake.segmentRequests).toEqual([ref('masking-ccdc'), ref('masking-ccdc')])
        expect(fake.observationBands).toEqual(['ndvi', 'ndvi'])
    })

    it('waits for an edit to what the reference builds to be saved, then reads once', async () => {
        await editor({selection: ref('masking-ccdc'), chart: true})

        await saveEdit('ccdc-1', {ccdcOptions: {dateFormat: 1, minObservations: 8}})
        expect(fake.segmentRequests).toHaveLength(1)

        await saved('ccdc-1')
        expect(fake.segmentRequests).toHaveLength(2)
    })

    it('reads nothing again for a title, layout, ui or unrelated recipe', async () => {
        await editor({selection: ref('masking-ccdc'), chart: true})

        await act(async () => actionBuilder('UNRELATED')
            .set(['process.loadedRecipes', 'ccdc-1', 'title'], 'Renamed')
            .set(['process.loadedRecipes', 'ccdc-1', 'layers'], {areas: {center: {}}})
            .set(['process.loadedRecipes', 'ccdc-1', 'ui'], {initialized: true})
            .set(['process.loadedRecipes', 'other-1'], {id: 'other-1', type: 'MOSAIC', model: {}})
            .dispatch())
        await settled()

        expect(fake.segmentRequests).toHaveLength(1)
    })

    it('reads nothing again for a reference selected in REF and cancelled', async () => {
        await editor({selection: ref('masking-ccdc'), chart: true, panels: ['reference']})

        await selectRecipe('Optical CCDC')
        await cancel()

        expect(alertsRecipe().model.reference).toEqual(ref('masking-ccdc'))
        expect(fake.segmentRequests).toHaveLength(1)
    })

    it('is held to the configured monitoring choice, as Retrieve is', async () => {
        await editor({selection: ref('masking-ccdc'), actions: true})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'probability_1')))
        await settled()

        expect(await opens('retrieve')).toBe(false)
        expect(await opens('chart')).toBe(false)
    })

    // The action is read rather than pressed: the panel open shields what lies outside it.
    it('is held to the reference applied, not to one selected in REF and cancelled', async () => {
        // Settings observation no longer retains the wrapper's mask. Execution may reload it after a candidate releases it.
        storeRecords(['mosaic-1'])
        await editor({selection: ref('masking-ccdc'), actions: true, panels: ['reference']})
        await editRecord('masking-mosaic', {imageMask: null})

        await selectRecipe('Forest mask')
        expect(actionButton('chart').disabled).toBe(false)
        await cancel()

        expect(alertsRecipe().model.reference).toEqual(ref('masking-ccdc'))
        expect(actionButton('chart').disabled).toBe(false)
    })

    it('over a segments asset reads no recipe and describes nothing, as before', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, chart: true, actions: true})

        expect(fake.segmentRequests).toEqual([expect.objectContaining({type: 'ASSET', id: SEGMENTS_ASSET})])
        expect(fake.calls.filter(([name]) => name === 'loadRecipe')).toEqual([])
    })
})

describe('a mosaic of the period, shown with the editor closed', () => {
    const MOSAIC = {visualizationType: 'monitoring', mosaicType: 'latest', visParams: {type: 'rgb', bands: ['red', 'green', 'blue']}}

    it('reads processing metadata, without requiring sliceable segment bands', async () => {
        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layers: [MOSAIC]})

        expect(gate('COLLECTION_MOSAIC')).toBe(null)
        expect(metadataReads()).toBe(1)
    })

    it('is held while the records of a chain the session does not hold are read, and refused once they show it leads to no segments', async () => {
        storeRecords(['masking-mosaic', 'mosaic-1'])
        fake.heldLoads = []
        await onAnotherMap({selection: ref('masking-mosaic'), unloaded: ['masking-mosaic', 'mosaic-1'], layers: [MOSAIC]})
        expect(gate('COLLECTION_MOSAIC')).toMatchObject({code: 'SOURCE_PENDING', wait: true})

        await answerHeldLoads()

        expect(gate('COLLECTION_MOSAIC')).toMatchObject({code: 'SOURCE_UNSUITABLE', withdraw: true})
        expect(previews.constructed).toEqual([])
        expect(metadataReads()).toBe(0)
    })

    it('is refused as unavailable, not left waiting, when those records cannot be read', async () => {
        fake.failingLoads = new Set(['masking-mosaic'])

        await onAnotherMap({selection: ref('masking-mosaic'), unloaded: ['masking-mosaic', 'mosaic-1'], layers: [MOSAIC]})

        expect(gate('COLLECTION_MOSAIC')).toMatchObject({code: 'SOURCE_UNAVAILABLE', wait: false})
        expect(previews.constructed).toEqual([])
    })
})

describe('the reference watched by several consumers', () => {
    // An asset stating no date representation proposes none, so the selection is left as it is.
    it('is read once for two layers and the editor', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {})

        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 1}, layers: [CHANGES, CHANGES_AGAIN], editor: true})

        expect(metadataReads()).toBe(1)
        expect(previews.constructed).toHaveLength(2)
    })

    it('stays watched while one of them closes, without being read again', async () => {
        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layers: [CHANGES, CHANGES_AGAIN]})
        const owner = runtime.evidenceOwnerOf(ALERTS)

        await show({layers: [CHANGES]})

        expect(runtime.evidenceOwnerOf(ALERTS)).toBe(owner)
        expect(metadataReads()).toBe(1)
        expect(gate('IMAGE_OUTPUT')).toBe(null)
    })

    it('is let go with the last: its read is cancelled, and the records it loaded are released', async () => {
        storeRecords(['asset-mosaic-1'])
        await onAnotherMap({selection: ref('asset-mosaic-1'), unloaded: ['asset-mosaic-1']})
        expect(loaded()).toContain('asset-mosaic-1')
        const evidence = alertsRecipe().ui.sourceEvidence
        fake.heldMetadata = []
        await act(async () => replaceCredentials())
        expect(fake.heldMetadata).toHaveLength(1)

        await show({layers: [], held: true})
        await answerHeldReads()

        expect(runtime.evidenceOwnerOf(ALERTS)).toBe(null)
        expect(alertsRecipe().ui.sourceEvidence).toBe(evidence)
        expect(loaded()).not.toContain('asset-mosaic-1')
    })
})

describe('reference-owned PRC values and consumer drafts', () => {
    const ownOptions = () => ({...defaultModel.options, corrections: ['SR'], brdfMultiplier: 12})
    const correctionField = () => document.querySelector('[data-label^="process.mosaic.panel.composite.form.corrections.label"]')

    it('shows producer corrections read-only, keeps an open masking draft on producer edit, and applies no reference copies', async () => {
        const options = ownOptions()
        await editor({selection: ref('ccdc-optical'), panels: ['options'], options})
        expect(correctionField().textContent).not.toContain('process.changeAlerts.processing.REFERENCE')
        expect(correctionField().querySelector('[data-tooltip]').dataset.tooltip).toContain('process.changeAlerts.processing.REFERENCE')
        expect([...correctionField().querySelectorAll('button')].every(button => button.disabled)).toBe(true)
        // The producer has SR off, despite the consumer's saved SR copy.
        expect(buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.surfaceReflectance.label').classList.contains(lookStyles.highlight)).toBe(false)
        expect(alertsRecipe().model.options).toBe(openedAlerts.model.options)
        await chooseButton('process.mosaic.panel.composite.form.cloudMasking.aggressive.label')
        await editRecord('ccdc-optical', {options: {corrections: ['BRDF'], brdfMultiplier: 3}})
        expect(alertsRecipe().model.options).toBe(openedAlerts.model.options)
        expect(buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.brdf.label').classList.contains(lookStyles.highlight)).toBe(true)
        expect(buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.surfaceReflectance.label').classList.contains(lookStyles.highlight)).toBe(false)
        expect(applyEnabled()).toBe(true)
        await apply()
        expect(alertsRecipe().model.options.corrections).toEqual(['SR'])
        expect(alertsRecipe().model.options.brdfMultiplier).toBe(12)
        expect(alertsRecipe().model.options.sepalCloudScoreMaxCloudProbability).toBe(25)
        expect(settingsOf(alertsRecipe()).model.options.corrections).toEqual(['BRDF'])
    })

    it('labels unrecorded asset settings as editable, preserves them on Cancel and saves an explicit fallback', async () => {
        const options = ownOptions()
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['options'], options})
        expect(correctionField().textContent).not.toContain('process.changeAlerts.processing.NOT_RECORDED')
        expect(correctionField().querySelector('[data-tooltip]').dataset.tooltip).toContain('process.changeAlerts.processing.NOT_RECORDED')
        const sr = buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.surfaceReflectance.label')
        expect(sr.disabled).toBe(false)
        await act(async () => sr.click())
        await cancel()
        expect(alertsRecipe().model.options).toBe(openedAlerts.model.options)
    })

    it('keeps SR recorded and BRDF editable when an asset records only SR', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, surfaceReflectance: false})
        const options = ownOptions()
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['options'], options})
        const sr = buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.surfaceReflectance.label')
        const brdf = buttonNamed(correctionField(), 'process.mosaic.panel.composite.form.corrections.brdf.label')
        expect(sr.disabled).toBe(true)
        expect(brdf.disabled).toBe(false)
        expect(correctionField().textContent).not.toContain('process.changeAlerts.processing.MIXED')
        expect(correctionField().querySelector('[data-tooltip]').dataset.tooltip).toContain('process.changeAlerts.processing.MIXED')
        await act(async () => brdf.click())
        await apply()
        expect(alertsRecipe().model.options.corrections).toEqual(['BRDF', 'SR'])
        expect(settingsOf(alertsRecipe()).model.options.corrections).toEqual(['BRDF'])
    })

    it('keeps radar labels unchanged, shows selected read-only settings, and offers no details editor for reference-owned speckle settings', async () => {
        const original = {...defaultModel.options, advanced: true, spatialSpeckleFilter: 'SNIC', kernelSize: 17, strongScatterers: 'FILTER'}
        const producer = RECORDS.find(({id}) => id === 'ccdc-radar')
        await editor({selection: ref(producer.id), panels: ['options'], options: original,
            sources: {dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, band: 'VV'},
            records: [{...producer, model: {...producer.model, options: {
                spatialSpeckleFilter: 'LEE_SIGMA', kernelSize: 7, sigma: 0.9,
                multitemporalSpeckleFilter: 'QUEGAN', numberOfImages: 4
            }}}]})
        const filterLabel = 'process.radarMosaic.panel.options.form.spatialSpeckleFilter.label'
        expect(field(filterLabel)).not.toBe(null)
        expect([...field(filterLabel).querySelectorAll('button')].every(button => button.disabled)).toBe(true)
        expect([...field(filterLabel).querySelectorAll('button')].filter(button => button.className.includes('highlight')).map(button => button.textContent))
            .toEqual(['process.radarMosaic.panel.options.form.spatialSpeckleFilter.leeSigma.label'])
        const kernelLabel = 'process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.kernelSize.label'
        const kernel = [...document.querySelectorAll('div')].find(element => element.textContent === kernelLabel)
        expect(kernel).toBeDefined()
        expect(container.textContent).not.toContain('process.changeAlerts.processing.REFERENCE')
        expect(container.textContent).not.toContain('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.label')
        await act(async () => kernel.click())
        expect(container.textContent).not.toContain('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.title')
        const countLabel = 'process.radarMosaic.panel.options.form.multitemporalSpeckleFilterOptions.numberOfImages.label'
        const count = [...document.querySelectorAll('div')].find(element => element.textContent === countLabel)
        expect(count).toBeDefined()
        await act(async () => count.click())
        expect(container.textContent).not.toContain('process.radarMosaic.panel.options.form.multitemporalSpeckleFilterOptions.title')
        await chooseButton('process.radarMosaic.panel.options.form.orbits.ascending.label')
        await apply()
        expect(alertsRecipe().model.options).toMatchObject({
            spatialSpeckleFilter: 'SNIC', kernelSize: 17, strongScatterers: 'FILTER', orbits: ['DESCENDING']
        })
    })

    it('does not offer details for a fallback that the selected filter does not use', async () => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, recipe_options: JSON.stringify({
            spatialSpeckleFilter: 'LEE', kernelSize: 7, strongScattererValues: [0, -5]
        })})
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['options'],
            options: {...defaultModel.options, advanced: true},
            sources: {dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, band: 'VV'}})
        const label = 'process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.kernelSize.label'
        const summary = [...document.querySelectorAll('div')].find(element => element.textContent === label)
        expect(summary).toBeDefined()
        await act(async () => summary.click())
        expect(field(label)).toBe(null)
        expect(container.textContent).not.toContain('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.title')
    })

    it.each(['Apply', 'Cancel'])('keeps unrecorded radar details editable with unchanged labels, then %s preserves reference copies', async action => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, recipe_options: JSON.stringify({
            spatialSpeckleFilter: 'LEE', kernelSize: 7
        })})
        const original = {...defaultModel.options, advanced: true, kernelSize: 17, strongScatterers: 'FILTER', strongScattererValues: [8, 3]}
        await editor({selection: {type: 'ASSET', id: RADAR_ASSET}, panels: ['options'], options: original,
            sources: {dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, band: 'VV'}})
        const label = 'process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.kernelSize.label'
        const summary = [...document.querySelectorAll('div')].find(element => element.textContent === label)
        await act(async () => summary.click())
        expect(field(label)).not.toBe(null)
        expect(field(label).classList.contains(widgetStyles.disabled)).toBe(true)
        const thresholdLabel = 'process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScattererValue1.label'
        const threshold = field(thresholdLabel)
        expect(threshold.querySelector('input').disabled).toBe(false)
        expect(explanationOf(thresholdLabel)).toContain('process.changeAlerts.processing.NOT_RECORDED')
        expect(container.textContent).not.toContain('process.radarMosaic.panel.options.form.spatialSpeckleFilterOptions.strongScatterers.label')
        await act(async () => type(threshold.querySelector('input'), '6'))
        expect(threshold.querySelector('input').value).toBe('6')
        expect(buttonNamed(threshold.closest('form'), 'button.apply').disabled).toBe(false)
        expect(alertsRecipe().model.options).toBe(openedAlerts.model.options)
        await act(async () => buttonNamed(threshold.closest('form'), action === 'Apply' ? 'button.apply' : 'button.cancel').click())
        expect(field(label)).toBe(null)
        const processingForm = field('process.radarMosaic.panel.options.form.spatialSpeckleFilter.label').closest('form')
        if (action === 'Apply') {
            expect(buttonNamed(processingForm, 'button.apply').disabled).toBe(false)
            await act(async () => buttonNamed(processingForm, 'button.apply').click())
            expect(alertsRecipe().model.options).toMatchObject({kernelSize: 17, strongScatterers: 'FILTER', strongScattererValues: [6, 3]})
        } else {
            await act(async () => buttonNamed(processingForm, 'button.close').click())
            expect(alertsRecipe().model.options).toBe(openedAlerts.model.options)
        }
    })

    // The alerts' readiness judges the processing their reference records (type/changeAlerts.js): what it finds is said
    // once, at REF, and holds the alerts and the mosaics beside them, as their layers read them.
    it('marks unreadable metadata at REF once and holds operations until refreshed metadata is repaired', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, processing: '{broken'})
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, panels: ['reference'], layer: MOSAIC_LAYER})
        expect(errorsOf(ASSET_INPUT)).toEqual([expect.stringContaining('process.changeAlerts.processing.unreadable')])
        expect(sourceProblems()).toEqual({reference: expect.stringContaining('process.changeAlerts.processing.unreadable')})
        expect(gate('IMAGE_OUTPUT')).toMatchObject({withdraw: true, code: 'CONFIGURATION_UNMET', section: REFERENCE_SECTION})
        expect(mosaicGate()).toMatchObject({withdraw: true, section: REFERENCE_SECTION})
        const model = alertsRecipe().model
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, processing: '{"options":{}}'})
        await act(async () => runtime.refreshOutput({recipeId: ALERTS, product: {name: 'IMAGE_OUTPUT'}}))
        await settled()
        expect(gate('IMAGE_OUTPUT')).toBe(null)
        expect(mosaicGate()).toBe(null)
        expect(errorsOf(ASSET_INPUT)).toEqual([])
        expect(sourceProblems()).toEqual({})
        expect(alertsRecipe().model).toBe(model)
    })

    it('holds the chart and Retrieve over unreadable metadata', async () => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 1, processing: '{broken'})
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, actions: true})

        expect(await opens('chart')).toBe(false)
        expect(await opens('retrieve')).toBe(false)
    })
})

// What the reference seeds of a new recipe, whose Sources hold no data sets until committed: the data sets it records are
// for Sources to propose as they first open (initialSources.js), not seeded.
describe('consumer ownership at the first Reference Apply', () => {
    const NEW_SOURCES = {cloudPercentageThreshold: 75}
    const defaults = {
        dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, cloudPercentageThreshold: 22,
        classification: 'private', breakpointBands: ['VV']
    }
    beforeEach(() => {
        fake.assets[RADAR_ASSET] = segmentsAsset(VALID_BANDS, {
            dateFormat: 1, recipe_sources: JSON.stringify(defaults),
            recipe_options: JSON.stringify({orbits: ['DESCENDING'], corrections: ['SR'], spatialSpeckleFilter: 'LEE', harmonics: 8})
        })
    })

    it.each(['Apply', 'Enter', 'Next'])('seeds once, atomically, through %s, leaving its data sets to Sources', async submission => {
        await editor({selection: {}, initialized: false, sources: NEW_SOURCES, panels: submission === 'Next' ? ['reference', 'sources'] : ['reference'], wizard: submission === 'Next'})
        const original = alertsRecipe().model
        await selectAsset(RADAR_ASSET)
        expect(alertsRecipe().model).toBe(original)
        const published = []
        const unsubscribe = store.subscribe(() => {
            if (alertsRecipe().model !== original) {
                published.push(alertsRecipe().model)
            }
        })
        if (submission === 'Apply') {
            await apply()
        } else if (submission === 'Enter') {
            await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
        } else {
            await act(async () => panelButton('button.next').click())
        }
        unsubscribe()
        expect(published.length).toBeGreaterThan(0)
        published.forEach(model => {
            expect(model.reference.id).toBe(RADAR_ASSET)
            expect(model.sources).toEqual({cloudPercentageThreshold: 22})
            expect(model.options.orbits).toEqual(['DESCENDING'])
            expect(model.options).not.toHaveProperty('spatialSpeckleFilter')
            expect(model.options).not.toHaveProperty('harmonics')
            expect(model.options.corrections).toEqual(original.options.corrections)
        })
        // What Sources then propose as they first open: the data sets the reference records, over the recipe's dates.
        expect(initialSectionModel(alertsRecipe(), 'sources', alertsRecipe().model.sources))
            .toMatchObject({dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}})
    })

    it('seeds consumer defaults at first Apply without copying Classification', async () => {
        await editor({selection: {}, initialized: false, sources: NEW_SOURCES, panels: ['reference']})
        await editRecord('ccdc-optical', {sources: {dataSets: {LANDSAT: ['LANDSAT_9']}, classification: 'private-classification', cloudPercentageThreshold: 26}})
        await selectRecipe('Optical CCDC')
        await apply()
        expect(alertsRecipe().model.sources).toEqual({cloudPercentageThreshold: 26})
    })

    it('seeds only the latest draft selection when an older answer arrives late', async () => {
        await editor({selection: {}, initialized: false, sources: NEW_SOURCES, panels: ['reference']})
        fake.heldMetadata = []
        await selectAsset(RADAR_ASSET)
        await selectRecipe('Optical CCDC')
        await answerHeldReads()
        await apply()
        expect(alertsRecipe().model.reference).toEqual(ref('ccdc-optical'))
        expect(alertsRecipe().model.sources).toEqual(NEW_SOURCES)
        expect(alertsRecipe().model.options).not.toHaveProperty('orbits')
    })

    it('does not seed from pending or cancelled candidate evidence', async () => {
        await editor({selection: {}, initialized: false, panels: ['reference']})
        const original = alertsRecipe().model
        fake.heldMetadata = []
        await selectAsset(RADAR_ASSET)
        await apply()
        expect(alertsRecipe().model).toBe(original)
        await cancel()
        await answerHeldReads()
        expect(alertsRecipe().model).toBe(original)
    })

    it('never reseeds a reference already applied, even before wizard completion', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, initialized: false, panels: ['reference']})
        const {sources, options} = alertsRecipe().model
        await selectAsset(RADAR_ASSET)
        await apply()
        expect(alertsRecipe().model.reference.id).toBe(RADAR_ASSET)
        expect(alertsRecipe().model.sources).toBe(sources)
        expect(alertsRecipe().model.options).toBe(options)
    })
})

describe('the editor opened over evidence a map already obtained', () => {
    const ASSET = {type: 'ASSET', id: SEGMENTS_ASSET}

    beforeEach(() => {
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {dateFormat: 2, recipe_sources: JSON.stringify(EXPORTED_SOURCES)})
    })

    it('preserves monitoring settings without reading the reference again', async () => {
        await onAnotherMap({selection: ref('asset-mosaic-1')})

        await show({editor: true})

        expect(alertsRecipe().model.sources.dataSets).toEqual({LANDSAT: ['LANDSAT_9']})
        expect(metadataReads()).toBe(1)
    })

    // Configured beside an asset selection, the representation is the selection's own; the editor seeds it as it would
    // on the first answer it saw.
    it('displays the recorded date representation without writing a saved fallback', async () => {
        await onAnotherMap({selection: ASSET})

        await show({editor: true})

        expect(alertsRecipe().model.reference.dateFormat).toBeUndefined()
        expect(alertsRecipe().ui.sourceEvidence.processing.fields.dateFormat.value).toBe(2)
    })

    it('leaves what the user edited since alone when it is opened again', async () => {
        await onAnotherMap({selection: ASSET, editor: true})
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'nbr')))

        await show({editor: false})
        await show({editor: true})

        expect(alertsRecipe().model.sources.band).toBe('nbr')
    })

    it('writes no configuration when an editor begins watching existing evidence', async () => {
        await onAnotherMap({selection: ref('asset-mosaic-1')})
        const models = [alertsRecipe().model]
        const unsubscribe = store.subscribe(() => {
            const model = alertsRecipe()?.model
            if (model !== models.at(-1)) {
                models.push(model)
                store.dispatch({type: 'UNRELATED'})
            }
        })

        await show({editor: true})
        unsubscribe()

        expect(models).toHaveLength(1)
        expect(models[0].sources.dataSets).toEqual({LANDSAT: ['LANDSAT_9']})
        expect(metadataReads()).toBe(1)
    })
})

describe('evidence published for alerts the session no longer holds', () => {
    it('does not bring their record back', async () => {
        fake.heldMetadata = []
        await onAnotherMap({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})

        await act(async () => store.dispatch(set(['process', 'loadedRecipes'], without(store.getState().process.loadedRecipes, ALERTS))))
        await answerHeldReads()

        expect(alertsRecipe()).toBeUndefined()
    })
})

describe('a dependency the user closed while its save is still settling', () => {
    it('is read as the draft it is, neither replaced nor let go by the watch', async () => {
        const draft = {...RECORDS.find(({id}) => id === 'masking-ccdc'), name: 'Edited, not yet saved'}
        storeRecords(['masking-ccdc'])
        await onAnotherMap({selection: ref('masking-ccdc'), saving: {'masking-ccdc': draft}})

        await show({layers: []})

        expect(store.getState().process.loadedRecipes['masking-ccdc']).toBe(draft)
        expect(fake.calls).not.toContainEqual(['loadRecipe', 'masking-ccdc'])
    })
})

describe('a reference its dependencies already know to be unsound', () => {
    it('is refused for that, with the changes still described', async () => {
        await editor({selection: ref(ALERTS)})

        expect(retrieve.retrieveOutput.output.dependencyValidity.status).toBe('INVALID')
        expect(retrieve.retrieveOutput.output.bands).not.toHaveLength(0)
        expect(decision()).toBe('BLOCKED')
    })
})

describe('the alerts drawn on the map', () => {
    it('are not requested while the reference is being checked, and are once it is known to suit', async () => {
        fake.heldMetadata = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layer: true})
        expect(previews.constructed).toHaveLength(0)

        await answerHeldReads()

        expect(previews.constructed).toHaveLength(1)
        expect(previews.shown).toBe(previews.constructed[0])
    })

    it('stay drawn while the reference is checked again, but not once what they are drawn from changes', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layer: true})
        const drawn = previews.shown
        fake.heldMetadata = []

        await act(async () => replaceCredentials())
        expect(gate('IMAGE_OUTPUT')).toMatchObject({wait: true})
        expect(previews.shown).toBe(drawn)

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'options', 'minConfidence'], 7)))

        expect(previews.shown).toBe(null)
        expect(previews.constructed).toEqual([drawn])
    })

    it('are taken away once the reference is found unsuitable, and requested again once a suitable one is selected', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, layer: true})
        expect(previews.constructed).toHaveLength(1)
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([['ndvi_rmse', 1]])

        await act(async () => replaceCredentials())
        await settled()

        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE})
        expect(previews.shown).toBe(null)
        expect(previews.constructed).toHaveLength(1)

        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'reference'], ref('masking-ccdc'))))
        await settled()

        expect(previews.constructed).toHaveLength(2)
        expect(previews.shown).toBe(previews.constructed[1])
    })
})

// Saved while its reference fitted none of the monitoring configured, and opened afresh. Replacing the reference in REF
// lets go of the replacement's records as the panel closes - they were read for the edit - just as the alerts begin
// observing it.
describe('a saved recipe whose reference no longer suits its monitoring, repaired in REF', () => {
    it('settles once a suitable reference is applied, and REF opens again without waiting', async () => {
        storeRecords(['ccdc-radar', 'ccdc-optical'])
        await editor({selection: ref('ccdc-radar'), panels: ['reference'], unloaded: ['ccdc-radar', 'ccdc-optical']})
        expect(Object.keys(sourceProblems())).toEqual(['sources'])
        await selectRecipe('Optical CCDC')
        fake.heldLoads = []

        await apply()
        expect(referenceStatus()?.state).toBe(CHECKING_SOURCE)
        await answerHeldLoads()

        expect(committedReference()).toEqual(ref('ccdc-optical'))
        expect(referenceStatus()).toBe(null)
        expect(sourceProblems()).toEqual({})
        expect(gate('IMAGE_OUTPUT')).toBe(null)
        await reopen('reference')
        expect(isBusy(RECIPE_INPUT)).toBe(false)
        expect(isChecking(RECIPE_INPUT)).toBe(false)
        expect(errorsOf(RECIPE_INPUT)).toEqual([])
        expect(warningsOf(RECIPE_INPUT)).toEqual([])
    })
})

describe('a recipe with no reference selected', () => {
    it('says nothing in REF before the form asks for one, but cannot be retrieved', async () => {
        await editor({selection: {}})

        expect(referenceStatus()).toBe(null)
        expect(decisionAtApply()).toBe('BLOCKED')
        expect(retrieve.readRetrieveOutput().output.diagnostics[0].code).toBe('SOURCE_MISSING')
    })
})

describe('evidence and the observation it was read by', () => {
    it('counts only for the observation the owner\'s live basis belongs to', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        const recipe = alertsRecipe()
        const owner = runtime.evidenceOwnerOf(ALERTS)
        const read = evidenceOwner =>
            readSourceRequirements({state: store.getState(), recipe, evidenceOwnerOf: () => evidenceOwner,
                heldFor: key => runtime.heldFor(key), now: Date.now()})[0]

        expect(read(owner).acquisition).toBe(CHECKED)
        expect(read({...owner, observationId: 'another observation'}).acquisition).toBe(CHECKING)
    })

    it('read again authorizes nothing on what the previous observation found, at any notification', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        fake.assets[SEGMENTS_ASSET] = segmentsAsset([['ndvi_rmse', 1]])
        fake.heldMetadata = []
        await act(async () => retrieve.refreshRetrieveOutput())
        const decisions = []
        const unsubscribe = store.subscribe(() => decisions.push(decisionAtApply()))

        act(() => fake.heldMetadata.forEach(answer => answer()))
        await settled()
        unsubscribe()

        expect(decisions.length).toBeGreaterThan(0)
        expect(decisions).not.toContain('RETRIEVABLE')
        expect(referenceStatus()).toMatchObject({state: UNSUITABLE_SOURCE})
    })
})

describe('a source runtime replaced while the store keeps the evidence', () => {
    it.each([
        ['suits once the replacement\'s observation settles', VALID_BANDS, 'RETRIEVABLE'],
        ['is refused once the replacement\'s observation settles', [['ndvi_rmse', 1]], 'BLOCKED']
    ])('authorizes nothing on the evidence the previous runtime published, and %s', async (_case, bands, settledDecision) => {
        // An asset stating no date representation is observed once, so the previous runtime's evidence is its first
        // observation's - the one a replacement would reach again if it counted from where the previous one began.
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(VALID_BANDS, {})
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET, dateFormat: 1}})
        expect(decisionAtApply()).toBe('RETRIEVABLE')
        fake.assets[SEGMENTS_ASSET] = segmentsAsset(bands, {})
        fake.heldMetadata = []

        await replaceRuntime()
        expect(fake.heldMetadata.length).toBeGreaterThan(0)
        expect(decisionAtApply()).not.toBe('RETRIEVABLE')
        act(() => fake.heldMetadata.forEach(answer => answer()))
        await settled()

        expect(decisionAtApply()).toBe(settledDecision)
    })
})

describe('a reference that could not be read', () => {
    it('settles to unavailable rather than checking, and Refresh reads it again and restores Retrieve', async () => {
        fake.failing.add(SEGMENTS_ASSET)
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        expect(referenceStatus()).toMatchObject({state: UNAVAILABLE_SOURCE, refresh: true})
        expect(decision()).toBe('BLOCKED')

        fake.failing.delete(SEGMENTS_ASSET)
        const reads = metadataReads()
        await act(async () => retrieve.refreshRetrieveOutput())

        expect(metadataReads()).toBeGreaterThan(reads)
        expect(referenceStatus()).toBe(null)
        expect(decision()).toBe('RETRIEVABLE')
    })
})

describe('Apply right after the session moves past what the reference was read on', () => {
    it.each([
        ['credentials are replaced', () => store.dispatch(set(['user', 'currentUser', 'googleTokens'], {accessToken: 'renewed'}))],
        ['a recipe the reference reads is edited', () => store.dispatch(set(['process', 'loadedRecipes', 'masking-ccdc', 'model', 'imageMask'], ref('ccdc-1')))],
        ['the asset it reads is changed by this session', () => assetsMutated([SEGMENTS_ASSET.split('/')])]
    ])('authorizes nothing on what was read before %s, and is authorized once the reference is read anew', async (_case, change) => {
        const selection = _case.startsWith('a recipe') ? ref('masking-ccdc') : {type: 'ASSET', id: SEGMENTS_ASSET}
        fake.heldVersions = _case.startsWith('the asset') ? [] : null
        await editor({selection})
        answerVersions()
        await settled()
        expect(decision()).toBe('RETRIEVABLE')
        const before = authorizedBy()

        act(() => {
            change()
            expect(authorizedBy()).not.toBe(before)
        })

        fake.versions[SEGMENTS_ASSET] = 'v2'
        // A mutation's first follow-up read is scheduled on the clock, not as a promise.
        for (let follow = 0; follow < 5; follow++) {
            answerVersions()
            await act(async () => new Promise(resolve => setTimeout(resolve, 0)))
        }
        expect(decision()).toBe('RETRIEVABLE')
    })

    it('is not authorized right after an explicit refresh, and is again once the reference is read anew', async () => {
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        fake.heldMetadata = []

        await act(async () => retrieve.refreshRetrieveOutput())

        expect(decisionAtApply()).not.toBe('RETRIEVABLE')
        expect(decision()).toBe('RESOLVING')
        act(() => fake.heldMetadata.forEach(answer => answer()))
        await settled()
        expect(decision()).toBe('RETRIEVABLE')
    })
})

describe('evidence answered before its asset\'s first token', () => {
    it('waits for the token rather than staying pending, and is authorized once it arrives', async () => {
        fake.heldVersions = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        expect(referenceStatus()).toMatchObject({state: CHECKING_SOURCE})
        expect(decision()).toBe('RESOLVING')

        answerVersions()
        await settled()

        expect(referenceStatus()).toBe(null)
        expect(decision()).toBe('RETRIEVABLE')
    })
})

describe('reading whether the reference suits', () => {
    it('starts no work: no request, no dispatch', async () => {
        await editor({selection: ref('masking-mosaic')})
        const calls = fake.calls.length
        const dispatch = vi.spyOn(store, 'dispatch')

        referenceStatus()
        decisionAtApply()

        expect(fake.calls).toHaveLength(calls)
        expect(dispatch).not.toHaveBeenCalled()
    })
})

describe('a Retrieve whose recipe nothing else watches', () => {
    it('has the reference read for it, and is authorized once it is known to suit', async () => {
        await editor({selection: ref('masking-ccdc'), owner: false})

        expect(decision()).toBe('RETRIEVABLE')
    })

    it('watches and judges the reference declared by its Process metadata', async () => {
        const original = registry.CHANGE_ALERTS
        const monitored = original.sourceRequirements.find(({role, section}) => role && section.id === 'sources')
        const section = {id: 'reference', label: 'Reference with NBR'}
        const observe$ = vi.fn(changeAlertsObservation.observe$)
        const definition = {
            ...original,
            sourceObservation: {...changeAlertsObservation, observe$},
            sourceRequirements: [...original.sourceRequirements, {...monitored, section, parameters: () => ({measure: 'nbr'})}]
        }
        const recipeReads = createRecipeReads(type => type === 'CHANGE_ALERTS' ? definition : registry[type])
        const submitTask = vi.fn()
        const submit = () => retrieve.submitRetrieveOutput({
            retrieveOptions: {destination: 'GEE'}, submitTask
        }).status

        fake.heldMetadata = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, owner: false, recipeReads})

        expect(observe$).toHaveBeenCalledTimes(1)
        expect(fake.heldMetadata).toHaveLength(1)
        expect(retrieve.readRetrieveOutput()).toMatchObject({
            pending: true, output: {diagnostics: [{code: 'SOURCE_PENDING'}]}
        })
        expect(submit()).toBe('REFUSED')
        await answerHeldReads()

        // The reference supplies NDVI, so the ordinary Change Alerts requirement would allow export here.
        expect(retrieve.readRetrieveOutput().output.diagnostics).toEqual([{code: 'SOURCE_UNSUITABLE', section: section.label}])
        expect(submit()).toBe('REFUSED')
        expect(submitTask).not.toHaveBeenCalled()

        fake.assets[SEGMENTS_ASSET] = segmentsAsset([...VALID_BANDS, ...measureBands('nbr')])
        await act(async () => retrieve.refreshRetrieveOutput())
        expect(observe$).toHaveBeenCalledTimes(2)
        expect(submit()).toBe('DISPATCH_STARTED')
        expect(submitTask).toHaveBeenCalledTimes(1)
    })

    it('skips the reference observation when its Process metadata declares no selected-source requirements', async () => {
        const original = registry.CHANGE_ALERTS
        const definition = {...original, sourceRequirements: original.sourceRequirements.filter(({role}) => !role)}
        const recipeReads = createRecipeReads(type => type === 'CHANGE_ALERTS' ? definition : registry[type])

        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}, owner: false, recipeReads})

        expect(metadataReads(SEGMENTS_ASSET)).toBe(0)
        expect(runtime.evidenceOwnerOf(ALERTS)).toBeNull()
        expect(decisionAtApply()).toBe('RETRIEVABLE')
    })
})

describe('a test ending while its editor is saving', () => {
    it('leaves nothing of that save to reach the next test\'s storage', async () => {
        compression.held = []
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        await act(async () => store.dispatch(set(['process', 'loadedRecipes', ALERTS, 'model', 'sources', 'band'], 'nbr')))
        const compressing = compression.held.splice(0)
        expect(compressing).not.toEqual([])

        await endTest()
        await editor({selection: {type: 'ASSET', id: SEGMENTS_ASSET}})
        const sent = fake.storage.saves.length
        await act(async () => {
            compressing.forEach(complete => complete())
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        expect(fake.storage.saves.slice(sent)).toEqual([])
    })
})

const SEGMENT_BANDS = [['tStart', 1], ['tEnd', 1], ['tBreak', 1], ['numObs', 1], ['changeProb', 1]]

// What ends each test: its UI unmounted, and the session of its store disposed - a save it was still compressing or
// sending reaches nothing after.
const endTest = async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
}

// A measure as segments carry it: its coefficients, RMSE and magnitude.
const measureBands = name => [[`${name}_coefs`, 2], [`${name}_rmse`, 1], [`${name}_magnitude`, 1]]

// Segments of a radar CCDC: everything the alerts and the chart read, for VV alone.
const RADAR_BANDS = [...SEGMENT_BANDS, ...measureBands('VV')]

// What the alerts read, and nothing more the chart plots.
const SLICEABLE_ONLY_BANDS = [['tStart', 1], ['tEnd', 1], ['ndvi_coefs', 2], ['ndvi_rmse', 1]]

const VALID_BANDS = [
    ['tStart', 1], ['tEnd', 1], ['tBreak', 1], ['numObs', 1], ['changeProb', 1],
    ['ndvi_coefs', 2], ['ndvi_rmse', 1], ['ndvi_magnitude', 1]
]

function ref(id) {
    return {type: 'RECIPE_REF', id}
}

const RECORDS = [
    {id: 'masking-ccdc', name: 'Masked CCDC', type: 'MASKING', model: {imageToMask: ref('ccdc-1'), imageMask: ref('mosaic-1')}},
    {id: 'masking-mosaic', name: 'Forest mask', type: 'MASKING', model: {imageToMask: ref('mosaic-1'), imageMask: ref('mosaic-1')}},
    {id: 'mosaic-1', name: 'Sentinel 2021', type: 'MOSAIC', model: {}},
    {id: 'asset-mosaic-1', name: 'Segments', type: 'ASSET_MOSAIC', model: {assetDetails: {assetId: SEGMENTS_ASSET}}},
    {
        id: 'ccdc-radar', name: 'Radar CCDC', type: 'CCDC',
        model: {
            sources: {dataSets: {SENTINEL_1: ['SENTINEL_1']}},
            options: {},
            ccdcOptions: {dateFormat: 1},
            dates: {startDate: '2017-01-01', endDate: '2021-01-01'}
        }
    },
    {
        id: 'ccdc-optical', name: 'Optical CCDC', type: 'CCDC',
        model: {
            sources: {dataSets: {LANDSAT: ['LANDSAT_9']}},
            options: {corrections: []},
            ccdcOptions: {dateFormat: 1},
            dates: {startDate: '2021-01-01', endDate: '2025-01-01'}
        }
    },
    {
        id: 'ccdc-1', name: 'CCDC', type: 'CCDC',
        model: {
            sources: {dataSets: {LANDSAT: ['NDVI']}},
            options: {corrections: []},
            ccdcOptions: {dateFormat: 1},
            dates: {startDate: '2015-01-01', endDate: '2021-01-01'}
        }
    }
].map(record => ({...record, revision: 1}))

const CLASSIFIER_INPUT = {imageId: 'i-1', type: 'RECIPE_REF', id: 'mosaic-1', bandSetSpecs: [{id: 'red', type: 'IMAGE_BANDS', included: ['red']}]}
const classifiedReference = multiple => [
    {...RECORDS.find(({id}) => id === 'ccdc-optical'), model: {
        ...RECORDS.find(({id}) => id === 'ccdc-optical').model,
        sources: {dataSets: {LANDSAT: ['LANDSAT_9']}, classification: 'classification-provider'}
    }},
    {...RECORDS.find(({id}) => id === 'mosaic-1'), model: {sources: {dataSets: {LANDSAT: ['LANDSAT_9']}}, compositeOptions: {corrections: []}}},
    {id: 'classification-provider', name: 'Classification provider', type: 'CLASSIFICATION', revision: 1, model: {
        inputImagery: {images: multiple ? [CLASSIFIER_INPUT, {...CLASSIFIER_INPUT, imageId: 'i-2'}] : [CLASSIFIER_INPUT]},
        classifier: {type: 'DECISION_TREE', decisionTree: '1) root 9 0 0 (0 1) *'}, legend: {entries: [{value: 1}]}
    }}
]

const LISTING = [
    {id: ALERTS, name: 'Alerts', type: 'CHANGE_ALERTS', revision: 1},
    ...RECORDS.map(({id, name, type}) => ({id, name, type, revision: 1}))
]

// An image asset as /assetMetadata answers for it: each band's grid as `dimensions`, its array rank on its type.
function segmentsAsset(bands, properties = {dateFormat: 1}) {
    return {
        type: 'Image',
        bandNames: bands.map(([name]) => name),
        bands: bands.map(([id, rank]) => ({
            id, crs: 'EPSG:4326', dimensions: [5015, 3093],
            data_type: {type: 'PixelType', precision: 'double', ...(rank === null ? {dimensions: null} : rank && {dimensions: rank})}
        })),
        properties
    }
}

const Probe = props => {
    retrieve = props
    return null
}
const RetrieveProbe = compose(Probe, withRetrieveOutput(), withRecipe())

const RuntimeProbe = compose(props => {
    runtime = props.sourceRuntime
    return null
}, withSourceRuntime())

// The session as it stands when the alerts are shown: their record and the recipes they may read, less any the session
// does not hold, and with any closed while a save of theirs is still settling - towards a revision the listing
// already names.
const sessionState = ({selection, tabs, unloaded = [], saving = {}, records = []}) => ({
    user: {currentUser: {googleTokens: {accessToken: 'token'}}},
    process: {
        loadedRecipes: {
            [ALERTS]: {id: ALERTS, type: 'CHANGE_ALERTS', revision: 1, model: alertsModel(selection), ui: {initialized: true}},
            [HOST]: {id: HOST, type: 'MOSAIC', revision: 1, model: {}, ui: {initialized: true}},
            ...Object.fromEntries(RECORDS.filter(({id}) => !unloaded.includes(id)).map(record => [record.id, record])),
            ...saving,
            ...Object.fromEntries(records.map(record => [record.id, record]))
        },
        recipes: [...LISTING, ...records.filter(record => !LISTING.some(({id}) => id === record.id))].map(summary => saving[summary.id] ? {...summary, revision: 2} : summary),
        recipeListing: {checkedAt: Date.now()},
        saveStates: Object.fromEntries(Object.keys(saving).map(id => [id, {status: 'SAVING', revision: 2, model: saving[id].model}])),
        projects: [],
        tabs
    },
    assets: {user: [SEGMENTS_ASSET, RADAR_ASSET, 'users/x/other-segments'].map(id => ({id, updateTime: 'T1'})), other: []},
    dimensions: {width: 1024, height: 768}
})

function alertsModel(selection) {
    return {
        reference: selection,
        sources: {dataSetType: 'OPTICAL', dataSets: {LANDSAT: ['LANDSAT_9']}, band: 'ndvi'},
        options: {corrections: []},
        date: {monitoringEnd: '2024-01-01', monitoringDuration: 1, monitoringDurationUnit: 'months', calibrationDuration: 2, calibrationDurationUnit: 'months'}
    }
}

const editor = async ({selection, owner = true, chart = false, chartBand = 'ndvi', layer = false, actions = false, panels = [], unloaded, initialized = true, wizard = false, options, records, sources, date, recipeReads}) => {
    const initialState = sessionState({selection, tabs: [{id: ALERTS}], unloaded, records})
    const alerts = initialState.process.loadedRecipes[ALERTS]
    alerts.ui.initialized = initialized
    if (options) alerts.model.options = options
    if (sources) alerts.model.sources = sources
    if (date) alerts.model.date = date
    // Alerts already saved are stored, and opened as navigation opens them; alerts being created are held by the session
    // alone.
    if (initialized) {
        fake.storage.store(alerts)
        delete initialState.process.loadedRecipes[ALERTS]
        initialState.process.tabs = []
    }
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    store.subscribe(() => firstListener())
    installStore(store)
    if (initialized) {
        openedAlerts = openStoredRecipe(store, fake.storage, ALERTS)
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider recipeReads={recipeReads}>
                <Recipe id={ALERTS}>
                    {owner ? <SourceEvidenceSync observation={changeAlertsObservation}/> : null}
                    <RetrieveProbe/>
                    <RuntimeProbe/>
                    {panels.length
                        ? (
                            <EventShield>
                                <PortalContainer/>
                                <PortalContainer id='panels'/>
                                <PortalContext id='panels'>
                                    {wizard
                                        ? <PanelWizard panels={panels} initialized={false}>{panels.map(id => <SectionPanel key={id} id={id}/>)}</PanelWizard>
                                        : panels.map(id => <SectionPanel key={id} id={id}/>)}
                                </PortalContext>
                            </EventShield>
                        )
                        : null}
                    {layer
                        ? (
                            <TabContext id={ALERTS} busyIn$={new Subject()}>
                                <RecipeImageLayer
                                    recipeRendererFor={recipeRendererFor}
                                    source={{id: ALERTS, sourceConfig: {recipeId: ALERTS}}}
                                    layerConfig={typeof layer === 'object' ? layer : {visualizationType: 'changes', mosaicType: 'latest', visParams: {type: 'continuous', bands: ['confidence']}}}
                                    map={{}}
                                />
                            </TabContext>
                        )
                        : null}
                    {actions
                        ? (
                            <MapContext map={SELECTING_MAP}>
                                {/* Where the chart's coordinate drawer floats. */}
                                <PortalContainer/>
                                <PortalContainer id='toolbar'/>
                                <PortalContext id='toolbar'>
                                    <Toolbar vertical>
                                        <span data-action='chart'><ChartPixelButton operations={CHART_OPERATIONS} onPixelSelected={latLng => selecting.charted.push(latLng)}/></span>
                                        <span data-action='retrieve'><RetrieveButton/></span>
                                    </Toolbar>
                                </PortalContext>
                            </MapContext>
                        )
                        : null}
                    {chart
                        ? (
                            <>
                                <PortalContainer id='chart-panel'/>
                                <PortalContext id='chart-panel'>
                                    <ChartPixel values={{selectedBand: chartBand}}/>
                                </PortalContext>
                            </>
                        )
                        : null}
                </Recipe>
            </SourceRuntimeProvider>
        </Provider>
    ))
    if (chart) {
        act(() => actionBuilder('CHART_PIXEL').set(['process.loadedRecipes', ALERTS, 'ui.chartPixel'], {lat: 0, lng: 0}).dispatch())
    }
    await settled()
}

// Starting a pixel selection is what opening the chart does; the pixel then clicked is the one charted.
const selecting = {listener: null, charted: []}
const SELECTING_MAP = {
    addOneShotClickListener: listener => {
        opened.push('chart')
        selecting.listener = listener
        return {remove: () => selecting.listener = null}
    },
    enterInteractionMode: () => ({remove: () => {}})
}

const clickMap = () => act(async () => selecting.listener?.({lat: 1, lng: 2}))

// Whether clicking a toolbar action opens it, as the user would.
const opens = async action => {
    opened.length = 0
    await act(async () => actionButton(action).click())
    return opened.includes(action)
}

// Whether a keyboard user can reach a toolbar action to activate it: what cannot take focus, Enter cannot press.
const reachesByKeyboard = action => {
    const button = actionButton(action)
    act(() => button.focus())
    const reached = document.activeElement === button
    act(() => button.blur())
    return reached
}

const actionButton = action => container.querySelector(`[data-action="${action}"] button`)

// A touch held on an action for longer than a long press takes.
const LONG_PRESS_MS = 1000
const startTouchPress = action => act(() => actionButton(action).dispatchEvent(
    new PointerEvent('pointerdown', {bubbles: true, pointerType: 'touch', clientX: 10, clientY: 10})
))

// Whether coordinates to chart can be entered: a long press on the chart offers a search for them.
const offersCoordinates = () => Boolean(document.querySelector('input[type="search"]'))

// The editor's own panels, opened as their buttons open them.
const SECTION_PANELS = {reference: Reference, date: DatePanel, sources: Sources, options: ProcessingOptions}

const SectionPanel = ({id}) => {
    const Panel = SECTION_PANELS[id]
    return <Panel/>
}

const ASSET_INPUT = 'process.changeAlerts.panel.reference.form.asset.label'
const RECIPE_INPUT = 'widget.recipeInput.label'
const RADAR_TYPE = 'process.changeAlerts.panel.sources.form.dataSetTypes.RADAR'
const SOURCES_SECTION = 'process.changeAlerts.panel.sources.button'
const REFERENCE_SECTION = 'process.changeAlerts.panel.reference.button'
const DATE_FORMAT = 'process.ccdc.panel.dates.form.dateFormat.label'
// A layer showing the monitoring mosaic, whose readiness it reads.
const MOSAIC_LAYER = {visualizationType: 'monitoring', mosaicType: 'latest', visParams: {type: 'rgb', bands: ['red', 'green', 'blue']}}
const DATE_SECTION = 'process.changeAlerts.panel.date.button'
const DATA_SET_TYPE = 'process.changeAlerts.panel.sources.form.dataSetType.label'
const DATA_SETS = 'process.changeAlerts.panel.sources.form.dataSets.label'
const BAND = 'process.changeAlerts.panel.sources.form.band.label'

// Selects an asset in REF as a user does: the kind of reference in its header, unless already chosen, then the asset,
// typed into the picker and chosen from what it offers.
const selectAsset = async id => {
    await chooseReferenceType('asset')
    const input = field(ASSET_INPUT).querySelector('input')
    await act(async () => input.click())
    await act(async () => type(input, id))
    await act(async () => option(id).click())
    await settled()
}

const selectRecipe = async name => {
    await chooseReferenceType('recipe')
    const input = field(RECIPE_INPUT).querySelector('input')
    await act(async () => input.click())
    await act(async () => type(input, name))
    await act(async () => option(name).click())
    await settled()
}

// A panel opened again, as its toolbar button opens it.
const reopen = async id => {
    await act(async () => panelActivations[id]())
    await settled()
}

const chooseReferenceType = async kind => {
    if (field(kind === 'asset' ? ASSET_INPUT : RECIPE_INPUT)) {
        return
    }
    await act(async () => panelButton(`process.sourceType.${kind === 'asset' ? 'ASSET' : 'RECIPE'}`).click())
}

const chooseDateFormat = key => chooseButton(`process.ccdc.panel.dates.form.dateFormat.${key}.label`)

const chooseButton = label => act(async () => panelButton(label).click())

const refresh = label => act(async () => buttonNamed(field(label), 'process.source.status.refresh').click())

const type = (input, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
}

// An option a list offers, as the element choosing it.
const option = label => [...document.querySelectorAll('[data-hook="option"]')].find(element => element.textContent === label)

const buttonNamed = (within, name) => [...within.querySelectorAll('button')].find(button => button.textContent === name)

// The field a label names.
const field = label => container.querySelector(`[data-label="${label}"]`)

// What a field's label says of it: its errors, warnings or tooltip, as the tooltip of the icon marking them.
const saidOf = (label, kind) => {
    const tooltip = field(label).querySelector(`[data-feedback="${kind}"]`)?.closest('[data-tooltip]')
    return tooltip ? JSON.parse(tooltip.dataset.tooltip) : []
}

const errorsOf = label => saidOf(label, 'error')

const warningsOf = label => saidOf(label, 'warning')

// What the label naming a field explains of it, a check it waits for included.
const explanationOf = label => saidOf(label, 'tooltip')

// Whether its label explains a check the field waits for, by the message saying so.
const isChecking = label => explanationOf(label).some(line => /checking/i.test(line))

// Whether the field shows itself busy, by the state its widget renders.
const isBusy = label => field(label).querySelector(`.${widgetStyles.busy}`) !== null

const offersRefresh = label => buttonNamed(field(label), 'process.source.status.refresh') !== undefined

const applyEnabled = () => !panelButton('button.apply').disabled

const panelButton = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

const apply = () => act(async () => panelButton('button.apply').click())

const cancel = () => act(async () => panelButton('button.cancel').click())

const committedReference = () => alertsRecipe().model.reference

// The editor mounted again under a new source runtime, over the store as it stood - published evidence included.
const replaceRuntime = async () => {
    const retained = store.getState()
    await act(async () => root.unmount())
    store.dispatch({type: 'RESTORE_RETAINED_STATE', reduce: () => retained})
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <Recipe id={ALERTS}>
                    <SourceEvidenceSync observation={changeAlertsObservation}/>
                    <RetrieveProbe/>
                    <RuntimeProbe/>
                </Recipe>
            </SourceRuntimeProvider>
        </Provider>
    ))
}

// The alerts shown in another recipe's map, their own editor closed unless asked for. `show` mounts what is shown now:
// layers of the alerts, and the editor, whose tab is opened and closed with it. The record is held while layers are
// shown, or while `held` - as a layer list naming them would.
const HOST = 'host-1'
let shown

const onAnotherMap = async ({selection, layers = [CHANGES], editor = false, unloaded, saving}) => {
    const initialState = sessionState({selection, tabs: [{id: HOST}], unloaded, saving})
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    shown = {layers: [], editor: false}
    await show({layers, editor})
}

const show = async next => {
    shown = {...shown, ...next}
    const tabs = [{id: HOST}, ...shown.editor ? [{id: ALERTS}] : []]
    await act(async () => {
        store.dispatch(set(['process', 'tabs'], tabs))
        root.render(
            <Provider store={store}>
                <SourceRuntimeProvider>
                    <RuntimeProbe/>
                    {shown.layers.length || shown.held ? <LayerSources/> : null}
                    <Recipe id={HOST}>
                        <TabContext id={HOST} busyIn$={new Subject()}>
                            {shown.layers.map((layerConfig, index) => (
                                <RecipeImageLayer
                                    key={index}
                                    recipeRendererFor={recipeRendererFor}
                                    source={{id: `alerts-layer-${index}`, sourceConfig: {recipeId: ALERTS}}}
                                    layerConfig={layerConfig}
                                    map={{}}
                                />
                            ))}
                        </TabContext>
                    </Recipe>
                    {shown.editor
                        ? (
                            <Recipe id={ALERTS}>
                                <SourceEvidenceSync observation={changeAlertsObservation}/>
                            </Recipe>
                        )
                        : null}
                </SourceRuntimeProvider>
            </Provider>
        )
    })
    await settled()
}

// What holds the alerts' record while their layers are shown, as the map's layer sources do.
const LayerSources = compose(({usingRecipe}) => {
    usingRecipe(ALERTS)
    return null
}, recipeAccess())

const CHANGES = {visualizationType: 'changes', mosaicType: 'latest', visParams: {type: 'continuous', bands: ['confidence']}}
const CHANGES_AGAIN = {...CHANGES, visParams: {...CHANGES.visParams, min: [0]}}

const EXPORTED_SOURCES = {dataSets: {LANDSAT: ['NDVI', 'NBR']}}

const storeRecords = ids => RECORDS.filter(({id}) => ids.includes(id)).forEach(record => fake.storage.store(record))

const loaded = () => Object.keys(store.getState().process.loadedRecipes)

const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([id]) => id !== key))

const settled = () => act(async () => {})

const answerHeldLoads = async () => {
    const held = fake.heldLoads
    fake.heldLoads = null
    act(() => held.forEach(answer => answer()))
    await settled()
}

const answerHeldSegments = async () => {
    const held = fake.heldSegments
    fake.heldSegments = null
    act(() => held.forEach(answer => answer()))
    await settled()
}

// An edit to a recipe closed while its save is still settling; then the save storage acknowledges, its revision adopted.
const saveEdit = async (id, changes) => {
    const model = {...recordOf(id).model, ...changes}
    await act(async () => actionBuilder('EDIT')
        .set(['process.loadedRecipes', id, 'model'], model)
        .set(['process.saveStates', id], {status: 'SAVING', revision: 1})
        .dispatch())
    await settled()
}

const saved = async id => {
    const record = {...recordOf(id), revision: 2}
    fake.storage.store(record)
    await act(async () => actionBuilder('SAVED')
        .set(['process.loadedRecipes', id], record)
        .set(['process.saveStates', id], {status: 'SAVED', revision: 2, model: record.model})
        .set('process.recipes', LISTING.map(summary => summary.id === id ? {...summary, revision: 2} : summary))
        .dispatch())
    await settled()
}

const recordOf = id => selectFrom(store.getState(), ['process.loadedRecipes', id])

// A recipe the reference reads, edited in this session.
const editRecord = async (id, model) => {
    await act(async () => actionBuilder('EDIT_RECORD').assign(['process.loadedRecipes', id, 'model'], model).dispatch())
    await settled()
}

const answerPickerReads = async () => {
    const held = fake.heldPickerMetadata
    fake.heldPickerMetadata = null
    act(() => held.forEach(answer => answer()))
    await settled()
}

const answerHeldReads = async () => {
    const held = fake.heldMetadata
    fake.heldMetadata = null
    act(() => held.forEach(answer => answer()))
    await settled()
}

// Does `during` when the store first notifies of what `change` does, before any listener that subscribed after the
// editor's store was created - the source runtime's among them - is told of it.
let firstListener = () => {}

const beforeTheRuntimeReacts = (change, during) => {
    firstListener = () => {
        firstListener = () => {}
        during()
    }
    try {
        change()
    } finally {
        firstListener = () => {}
    }
}

// A token read for an asset, recorded as the source runtime records one.
const tokenRead = (assetId, version) => store.dispatch(set(['process', 'assetEvidence', 'assets', assetId, 'version'], version))

// Credentials say nothing of the pixels a drawing shows, but evidence read under the previous ones is read again.
const replaceCredentials = () => store.dispatch(set(['user', 'currentUser', 'googleTokens'], {accessToken: `renewed-${Math.random()}`}))

const answerVersions = () => {
    const held = fake.heldVersions || []
    fake.heldVersions = fake.heldVersions && []
    act(() => held.forEach(answer => answer()))
}

const set = (path, value) => ({
    type: 'SET',
    reduce: state => setIn(state, path, value)
})

const setIn = (object, [key, ...rest], value) =>
    ({...object, [key]: rest.length ? setIn(object?.[key] || {}, rest, value) : value})

const alertsRecipe = () => selectFrom(store.getState(), ['process.loadedRecipes', ALERTS])

// Whether a new request for an operation over the alerts may start, read from the store as it stands.
const gate = operation =>
    requestGate({state: store.getState(), recipe: alertsRecipe(), operation, evidenceOwnerOf: id => runtime.evidenceOwnerOf(id), now: Date.now(), heldFor: key => runtime.heldFor(key)})

// What a monitoring mosaic's layer is held to by the alerts' own configuration, as its selector reads it.
const mosaicGate = () => mapProductGate({
    state: store.getState(), recipe: alertsRecipe(), heldFor: key => runtime.heldFor(key),
    product: {name: 'COLLECTION_MOSAIC', parameters: {period: 'monitoring', mosaicType: 'latest'}}
})

// The durations Dates edits, monitoring's then calibration's.
const durationInputs = () => [...container.querySelectorAll('input[type="number"]')]

const sourceProblems = () =>
    sourceProblemsOfState(store.getState(), ALERTS, id => runtime.evidenceOwnerOf(id), Date.now(), key => runtime.heldFor(key))

const referenceStatus = () =>
    selectedSourceStatusOfState(store.getState(), ALERTS, 'reference', id => runtime.evidenceOwnerOf(id), Date.now(), key => runtime.heldFor(key))

const decide = ({output, pending}) =>
    retrieveDecision({output, pending, names: output.bands.map(({name}) => name), destination: 'GEE'}).status

// What the panel shows, from its last render.
const decision = () => decide(retrieve.retrieveOutput)

// What a submission decides from, read from the store as it stands at that moment.
const decisionAtApply = () => decide(retrieve.readRetrieveOutput())

// The observation whose evidence a submission now would be authorized on, if any. Updates are synchronous with the
// change, so an observation over records the session holds may already have read them anew.
const authorizedBy = () => decisionAtApply() === 'RETRIEVABLE' ? alertsRecipe().ui.sourceEvidence.observationId : null

const metadataReads = asset => fake.calls.filter(([name, id]) => name === 'assetMetadata' && (!asset || id === asset)).length

// What the chart panel says, besides its graph.
const chartText = () => container.textContent

// The selector choosing what a layer shows, in the map area menu.
const LAYER_SELECTOR = 'map.visualizationSelector.label'
