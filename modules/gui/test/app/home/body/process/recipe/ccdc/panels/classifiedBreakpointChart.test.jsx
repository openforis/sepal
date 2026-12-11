import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {finalize, of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import ccdc from '~/app/home/body/process/recipe/ccdc/ccdc'
import * as graphView from '~/app/home/body/process/recipe/ccdc/ccdcGraph'
import {RecipeActions} from '~/app/home/body/process/recipe/ccdc/ccdcRecipe'
import {CHART_OPERATIONS, ChartPixel} from '~/app/home/body/process/recipe/ccdc/panels/chartPixel'
import {ChartPixelButton} from '~/app/home/body/process/recipe/charts/chartPixelButton'
import classification from '~/app/home/body/process/recipe/classification/classification'
import opticalMosaic from '~/app/home/body/process/recipe/opticalMosaic/opticalMosaic'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {MapContext} from '~/app/home/map/mapContext'
import * as events from '~/eventPublisher'
import {select} from '~/store'
import {Form} from '~/widget/form'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {Toolbar} from '~/widget/toolbar/toolbar'
import * as tooltip from '~/widget/tooltip'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The Classification a CCDC's Sources select is part of its analysis, whatever its breakpoint bands (type/ccdc.js): once
// it cannot be trained - it stores no training points - an open chart closes, letting go of what it was reading, and
// its action is withdrawn until the Classification can be trained again, or Sources select none. The registrations, store, source runtime, readiness, chart and
// its action are real; Earth Engine, storage, the map, the graph renderer and the toolbar's and band picker's widgets
// are replaced.

const {loadCCDCSegments$, loadTimeSeriesObservations$} = {
    loadCCDCSegments$: vi.fn(),
    loadTimeSeriesObservations$: vi.fn()
}
const io = {storage: null}
stubPanelApi(() => ({
    gee: {
        loadCCDCSegments$,
        loadTimeSeriesObservations$,
        bands$: ({recipe}) => of(recipe?.type === 'CCDC'
            ? ['tStart', 'tEnd', 'tBreak', 'numObs', 'changeProb', 'ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude']
            : ['red', 'nir'].map(name => ({name, arrayDimensions: 0}))),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))})
    },
    recipe: {load$: id => io.storage.load$(id), save$: request => io.storage.save$(request), loadAll$: () => of(LISTING)}
}))
stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
stubPanelFunctions(events, {publishEvent: () => {}})
stubPanelFunctions(Notifications, {error: () => {}})
stubPanelFunctions(tooltip, {Tooltip: ({children}) => children})
stubPanelFunctions(Toolbar, {Button: ({onClick, disabled}) => <button type='button' aria-label='chart' disabled={disabled} onClick={onClick}/>})
stubPanelFunctions(graphView, {CCDCGraph: () => <output aria-label='graph'/>})
stubPanelFunctions(Form, {
    Combo: ({input, options}) =>
        <select aria-label='band' value={input.value || ''} onChange={event => input.set(event.target.value)}>
            {options.map(({value}) => <option key={value} value={value}>{value}</option>)}
        </select>
})

registerPanelRecipeTypes(() => [ccdc(), classification(), opticalMosaic()])

let root, container, map

beforeEach(() => {
    loadCCDCSegments$.mockReset().mockReturnValue(of({tStart: [], tEnd: [], tBreak: [], changeProb: [], numObs: []}))
    loadTimeSeriesObservations$.mockReset().mockReturnValue(of({features: []}))
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe.each([
    ['a breakpoint band its Classification computes', ['ndvi', 'probability_1']],
    ['breakpoint bands of the images alone', ['ndvi']]
])('an open CCDC chart fitting %s', (_case, breakpointBands) => {
    it('closes, letting go of the segments it was reading, and withdraws its action, once that Classification stores no points', async () => {
        const pending = new Subject()
        let cancelled = false
        loadCCDCSegments$.mockReturnValueOnce(pending.pipe(finalize(() => cancelled = true)))
        await open({breakpointBands})
        await chartAt(PIXEL)
        expect(loadCCDCSegments$).toHaveBeenCalledTimes(1)

        await holdTrainingData([])

        expect(chartPixel()).toBe(null)
        expect(cancelled).toBe(true)
        expect(loadCCDCSegments$).toHaveBeenCalledTimes(1)
        expect(chartButton().disabled).toBe(true)
    })

    it('is offered again once the Classification stores points again, reading the segments once a pixel is charted again', async () => {
        await open({breakpointBands})
        await chartAt(PIXEL)
        await holdTrainingData([])
        expect(chartButton().disabled).toBe(true)

        await holdTrainingData([COLLECTED])
        expect(chartButton().disabled).toBe(false)
        await chartAt(OTHER_PIXEL)

        expect(loadCCDCSegments$).toHaveBeenCalledTimes(2)
        expect(loadCCDCSegments$.mock.lastCall[0]).toMatchObject({latLng: OTHER_PIXEL, bands: ['ndvi']})
    })

    it('is offered again once Sources select no Classification', async () => {
        await open({breakpointBands: ['ndvi']})
        await chartAt(PIXEL)
        await holdTrainingData([])
        expect(chartButton().disabled).toBe(true)

        await act(async () => actionBuilder('DESELECT')
            .set(['process.loadedRecipes', CCDC, 'model.sources.classification'], null)
            .set(['process.loadedRecipes', CCDC, 'model.sources.breakpointBands'], ['ndvi'])
            .dispatch())
        await settled()

        expect(chartButton().disabled).toBe(false)
    })
})

const CCDC = 'ccdc-1'
const CLASSIFICATION = 'classification-1'
const MOSAIC = 'mosaic-1'
const PIXEL = {lat: 1, lng: 2}
const OTHER_PIXEL = {lat: 3, lng: 4}
const COLLECTED = {dataSetId: 'collected', type: 'COLLECTED', name: 'Collected', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}

const LISTING = [
    {id: CCDC, name: 'CCDC', type: 'CCDC', revision: 1},
    {id: CLASSIFICATION, name: 'Classification', type: 'CLASSIFICATION', revision: 1},
    {id: MOSAIC, name: 'Mosaic', type: 'MOSAIC', revision: 1}
]

// Over Landsat 8 scenes, its breakpoint bands as given.
const ccdcRecipe = ({breakpointBands}) => ({
    id: CCDC,
    type: 'CCDC',
    title: 'CCDC',
    revision: 1,
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSetType: 'OPTICAL', classification: CLASSIFICATION, dataSets: {LANDSAT: ['LANDSAT_8']}, assets: [], cloudPercentageThreshold: 75, breakpointBands},
        options: {corrections: ['SR']},
        opticalPreprocess: {corrections: ['SR']},
        ccdcOptions: {dateFormat: 1}
    },
    ui: {initialized: true}
})

// A Sentinel-2 mosaic, described from its configuration: a Classification over it observes nothing.
const mosaicRecipe = () => ({
    id: MOSAIC,
    type: 'MOSAIC',
    title: 'Mosaic',
    revision: 1,
    model: {
        dates: {targetDate: '2023-07-01', seasonStart: '2023-01-01', seasonEnd: '2024-01-01', yearsBefore: 0, yearsAfter: 0},
        sources: {dataSets: {SENTINEL_2: ['SENTINEL_2']}, cloudPercentageThreshold: 100},
        compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}
    },
    ui: {initialized: true}
})

// A Random Forest storing training points.
const classificationRecipe = () => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    title: 'Classification',
    revision: 1,
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', class: 'IMAGE_BANDS', included: ['red', 'nir']}]}]},
        legend: {entries: [{id: 'a', value: 1, label: 'A', color: '#000000'}, {id: 'b', value: 2, label: 'B', color: '#ffffff'}]},
        classifier: {type: 'RANDOM_FOREST'},
        trainingData: {dataSets: [COLLECTED]}
    },
    ui: {initialized: true}
})

const chartPixel = () => select(['process.loadedRecipes', CCDC, 'ui.chartPixel']) ?? null

const chartButton = () => container.querySelector('button[aria-label=chart]')

// The pixel is chosen on the map, as the chart's action has it listen for.
const chartAt = async latLng => {
    await act(async () => chartButton().click())
    await act(async () => map.click(latLng))
    await settled()
}

const holdTrainingData = async dataSets => {
    await act(async () => actionBuilder('EDIT_TRAINING_DATA')
        .set(['process.loadedRecipes', CLASSIFICATION, 'model.trainingData.dataSets'], dataSets)
        .dispatch())
    await settled()
}

// A map that hands the pixel clicked to whoever listens for one.
const mapOf = () => {
    let listener = null
    return {
        getZoom: () => 1,
        setView: () => {},
        addOneShotClickListener: callback => {
            listener = callback
            return {remove: () => listener = null}
        },
        enterInteractionMode: () => ({remove: () => {}}),
        click: latLng => listener?.(latLng)
    }
}

async function open({breakpointBands}) {
    const records = [ccdcRecipe({breakpointBands}), classificationRecipe(), mosaicRecipe()]
    const initialState = {
        dimensions: {width: 1024, height: 768},
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: Object.fromEntries(records.map(record => [record.id, record])),
            recipes: LISTING,
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: [],
            tabs: [{id: CCDC}]
        }
    }
    io.storage = recipeStorage()
    const opening = storedOpenRecipes(initialState, io.storage)
    const store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    opening.openIn(store)
    map = mapOf()
    const recipeActions = RecipeActions(CCDC)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <MapContext map={map}>
                    <PortalContainer id='chart-panel'/>
                    <PortalContext id='chart-panel'>
                        <Recipe id={CCDC}>
                            <ChartPixelButton operations={CHART_OPERATIONS} onPixelSelected={latLng => recipeActions.setChartPixel(latLng)}/>
                            <ChartPixel values={{selectedBand: 'ndvi'}}/>
                        </Recipe>
                    </PortalContext>
                </MapContext>
            </SourceRuntimeProvider>
        </Provider>
    ))
    await settled()
}

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
