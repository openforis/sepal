import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {Observable, of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {actionBuilder} from '~/action-builder'
import ccdc from '~/app/home/body/process/recipe/ccdc/ccdc'
import * as graphView from '~/app/home/body/process/recipe/ccdc/ccdcGraph'
import {ChartPixel as CcdcChartPixel} from '~/app/home/body/process/recipe/ccdc/panels/chartPixel'
import {ChartPixel as TimeSeriesChartPixel} from '~/app/home/body/process/recipe/timeSeries/panels/chartPixel'
import timeSeries from '~/app/home/body/process/recipe/timeSeries/timeSeries'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {select} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// An open chart reads its pixel while what its recipe's type declares it requires is met (pixelOperationsAvailability),
// and decides what to read, clear or close in pixelChartUpdate, covered with the rest of its rules directly
// (pixelChartUpdate.test.js, pixelObservationsAvailability.test.js). These cover what only the mounted chart can show: what
// is drawn and what is requested are let go of while the Classification is held, a late answer to an earlier request
// draws nothing, and the band picker asks for the pixel and band chosen. The registrations, readiness, store, chart and
// picker are real; the Earth Engine requests and the graph renderer are replaced.

const {loadCCDCSegments$, loadTimeSeriesObservations$} = {loadCCDCSegments$: vi.fn(), loadTimeSeriesObservations$: vi.fn()}
stubPanelApi(() => ({gee: {loadCCDCSegments$, loadTimeSeriesObservations$}}))
stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
registerPanelRecipeTypes(() => [ccdc(), timeSeries()])

const graph = {chart: null}
stubPanelFunctions(graphView, {
    CCDCGraph: ({chart}) => {
        graph.chart = chart
        return <output aria-label='chart'/>
    }
})
globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container

beforeEach(() => {
    graph.chart = null
    loadCCDCSegments$.mockReset().mockReturnValue(of(NO_SEGMENTS))
    loadTimeSeriesObservations$.mockReset().mockReturnValue(of({features: []}))
})

afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('an open Time Series chart', () => {
    it('is cleared and stops reading while the classification is held, drawing fresh data once it is released, never a late old answer', () => {
        const earlier = watched(readingOf(STALE))
        loadTimeSeriesObservations$.mockReturnValueOnce(earlier.read$)
        openChart(TimeSeriesChartPixel, recipeOf('TIME_SERIES'), classificationOver(COMPATIBLE))
        expect(drawn()).toEqual(readingOf(STALE))

        releaseClassification()

        expect(earlier.cancelled()).toBe(true)
        expect(drawn()).toBe(null)
        expect(chartPixel()).toEqual(PIXEL)
        act(() => earlier.answer(readingOf(STALE)))
        expect(drawn()).toBe(null)

        loadTimeSeriesObservations$.mockReturnValue(of(readingOf(CURRENT)))
        holdClassification(classificationOver(COMPATIBLE))
        expect(drawn()).toEqual(readingOf(CURRENT))
        act(() => earlier.answer(readingOf(STALE)))
        expect(drawn()).toEqual(readingOf(CURRENT))
    })

    it('reads the pixel at the band chosen in the picker', () => {
        openChart(TimeSeriesChartPixel, recipeOf('TIME_SERIES'), classificationOver(COMPATIBLE))

        chooseBand('nir')

        expect(loadTimeSeriesObservations$).toHaveBeenCalledTimes(2)
        expect(loadTimeSeriesObservations$.mock.lastCall[0]).toMatchObject({latLng: PIXEL, bands: ['nir']})
    })
})

describe('an open CCDC chart', () => {
    it('is cleared and stops reading both segments and observations while the classification is held, reading both again once it is released, then closes if only its segments are refused', () => {
        const segments = watched(NO_SEGMENTS)
        const observations = watched(readingOf(STALE))
        loadCCDCSegments$.mockReturnValueOnce(segments.read$)
        loadTimeSeriesObservations$.mockReturnValueOnce(observations.read$)
        openChart(CcdcChartPixel, recipeOf('CCDC', {breakpointBands: ['regression']}), classificationOver(COMPATIBLE))
        expect(graph.chart.observations).toEqual(readingOf(STALE))

        releaseClassification()

        expect([segments.cancelled(), observations.cancelled()]).toEqual([true, true])
        expect(container.querySelector('output')).toBe(null)
        expect(chartPixel()).toEqual(PIXEL)

        const currentSegments = {...NO_SEGMENTS}
        loadCCDCSegments$.mockReturnValue(of(currentSegments))
        loadTimeSeriesObservations$.mockReturnValue(of(readingOf(CURRENT)))
        holdClassification(classificationOver(COMPATIBLE))
        expect(loadCCDCSegments$).toHaveBeenCalledTimes(2)
        expect(loadTimeSeriesObservations$).toHaveBeenCalledTimes(2)
        act(() => {
            segments.answer(NO_SEGMENTS)
            observations.answer(readingOf(STALE))
        })
        expect(graph.chart.segments).toBe(currentSegments)
        expect(graph.chart.observations).toEqual(readingOf(CURRENT))

        holdClassification(classificationOver(COMPATIBLE, {type: 'SVM', svmType: 'C_SVC'}))

        expect(chartPixel()).toBe(null)
        expect(loadCCDCSegments$).toHaveBeenCalledTimes(2)
        expect(loadTimeSeriesObservations$).toHaveBeenCalledTimes(2)
    })
})

const ID = 'recipe-1'
const CLASSIFICATION = 'classification-1'
const PIXEL = {lat: 1, lng: 2}
const COMPATIBLE = ['red', 'nir', 'ndvi']
const LEGEND = {entries: [{value: 1}, {value: 2}]}
const NO_SEGMENTS = {tStart: [], tEnd: [], tBreak: [], changeProb: [], numObs: []}
const STALE = 1
const CURRENT = 2

const readingOf = value => ({features: [{properties: {date: {value: 0}, value}}]})

// A read that has answered once and is still open, as one streaming chunks is: what it shows is drawn while it lasts.
const watched = first => {
    const subscribers = []
    let cancelled = false
    return {
        read$: new Observable(subscriber => {
            subscribers.push(subscriber)
            subscriber.next(first)
            return () => cancelled = true
        }),
        answer: answer => subscribers.forEach(subscriber => subscriber.next(answer)),
        cancelled: () => cancelled
    }
}

const recipeOf = (type, {breakpointBands = ['ndvi']} = {}) => ({
    id: ID,
    type,
    title: 'Recipe',
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, breakpointBands, classification: CLASSIFICATION},
        options: {corrections: ['SR']},
        ccdcOptions: {dateFormat: 0}
    },
    ui: {}
})

// A Landsat mosaic, described from its configuration: a Classification over it needs no observation.
const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}

// A Classification over the mosaic, its classifier reading the features given, trainable.
const classificationOver = (included, classifier = {type: 'RANDOM_FOREST'}) => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC.id, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}]},
        legend: LEGEND,
        trainingData: {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}]},
        classifier
    }
})

const chartPixel = () => select(['process.loadedRecipes', ID, 'ui.chartPixel']) ?? null

const drawn = () => container.querySelector('output') ? graph.chart.observations : null

const releaseClassification = () => act(() => actionBuilder('RELEASE_CLASSIFICATION')
    .del(['process.loadedRecipes', CLASSIFICATION])
    .dispatch())

const holdClassification = classification => act(() => actionBuilder('HOLD_CLASSIFICATION')
    .set(['process.loadedRecipes', CLASSIFICATION], classification)
    .dispatch())

const chooseBand = band => {
    act(() => container.querySelector('[class*=inputContainer]').dispatchEvent(new MouseEvent('click', {bubbles: true})))
    const option = [...container.querySelectorAll('#defaultPortalContainer [data-hook=option]')].find(({textContent}) => textContent === band)
    act(() => option.dispatchEvent(new MouseEvent('click', {bubbles: true})))
}

const openChart = (ChartPixel, recipe, classification) => {
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {
            loadedRecipes: Object.fromEntries([recipe, classification, MOSAIC].map(record => [record.id, record])),
            tabs: [{id: recipe.id}],
            saveStates: {},
            recipes: []
        }
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}><EventShield>
            <PortalContainer/>
            <PortalContainer id='chart-panel'/>
            <PortalContext id='chart-panel'>
                <Recipe id={recipe.id}>
                    <ChartPixel values={{selectedBand: 'ndvi'}}/>
                </Recipe>
            </PortalContext>
        </EventShield></Provider>
    ))
    act(() => actionBuilder('CHART_PIXEL')
        .set(['process.loadedRecipes', ID, 'ui.chartPixel'], PIXEL)
        .dispatch())
}
