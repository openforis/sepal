import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import ccdc from '~/app/home/body/process/recipe/ccdc/ccdc'
import {CHART_OPERATIONS as CCDC_CHART} from '~/app/home/body/process/recipe/ccdc/panels/chartPixel'
import {ChartPixelButton} from '~/app/home/body/process/recipe/charts/chartPixelButton'
import {sourceProblemsOfState} from '~/app/home/body/process/recipe/requirements/selectedSourceStatus'
import {CHART_OPERATIONS as TIME_SERIES_CHART} from '~/app/home/body/process/recipe/timeSeries/panels/chartPixel'
import timeSeries from '~/app/home/body/process/recipe/timeSeries/timeSeries'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {MapContext} from '~/app/home/map/mapContext'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {Toolbar} from '~/widget/toolbar/toolbar'
import {registerPanelRecipeTypes} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The chart action of a recipe whose chart runs operations at its pixel (`operations`): offered only while what the recipe's type
// declares they require is met, and a pixel being chosen when that stops is no longer chosen. A recipe charting
// segments alone is offered as its segment requirements say, whatever its observations would require. The
// registrations, readiness, store and toolbar are real; the map is replaced.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
registerPanelRecipeTypes(() => [ccdc(), timeSeries()])

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container

afterEach(disposeInstalledSessions)

afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
})

describe.each(['TIME_SERIES', 'CCDC'])('the chart action of a %s', type => {
    it('is not offered where the classification does not suit the images, and is again once it does', () => {
        render(type, classificationOver(RADAR_STATISTICS))
        expect(chartButton().disabled).toBe(true)

        holdClassification(classificationOver(COMPATIBLE))

        expect(chartButton().disabled).toBe(false)
    })

    it('waits, not offered, while the classification is still to be read', () => {
        render(type, null)

        expect(chartButton().disabled).toBe(true)
    })

    it('stops choosing a pixel once the classification is found not to suit the images', () => {
        const {map} = render(type, classificationOver(COMPATIBLE))
        act(() => chartButton().click())
        expect(map.listening).toBe(true)

        holdClassification(classificationOver(RADAR_STATISTICS))

        expect(map.listening).toBe(false)
        expect(map.interacting).toBe(false)
        expect(chartButton().disabled).toBe(true)
    })

    it('is offered by its segment requirements alone where its chart runs nothing at its pixel', () => {
        render(type, classificationOver(RADAR_STATISTICS), {operations: []})

        expect(chartButton().disabled).toBe(false)
    })
})

// CCDC's chart fits segments at its pixel beside reading observations there, and is held to what both require: a
// breakpoint band its classification no longer provides withdraws the action, the Sources saying why, until repaired.
describe('the chart action of a CCDC', () => {
    it('is withdrawn once its classification no longer provides a breakpoint band, the Sources saying why', () => {
        const {store} = render('CCDC', classificationOver(COMPATIBLE), {breakpointBands: ['regression']})
        expect(chartButton().disabled).toBe(false)

        holdClassification(classificationOver(COMPATIBLE, {type: 'SVM', svmType: 'C_SVC'}))

        expect(chartButton().disabled).toBe(true)
        expect(sourceProblemsOfState(store.getState(), ID, undefined, Date.now(), () => null))
            .toEqual({sources: 'process.source.classifiedOutputs.breakpointBands'})
    })

    it.each([
        ['breakpoint bands it provides', () => editBreakpointBands(['ndvi'])],
        ['a classification providing the regression', () => holdClassification(classificationOver(COMPATIBLE))]
    ])('is offered again once repaired by %s', (_case, repair) => {
        render('CCDC', classificationOver(COMPATIBLE, {type: 'SVM', svmType: 'C_SVC'}), {breakpointBands: ['regression']})
        expect(chartButton().disabled).toBe(true)

        repair()

        expect(chartButton().disabled).toBe(false)
    })
})

const ID = 'recipe-1'
const CLASSIFICATION = 'classification-1'
const COMPATIBLE = ['red', 'nir', 'ndvi']
const RADAR_STATISTICS = ['VV_mean', 'VH_med']

// The operations each type's chart runs at its pixel, as its toolbar holds its action to them.
const OPERATIONS = {TIME_SERIES: TIME_SERIES_CHART, CCDC: CCDC_CHART}

const recipeOf = (type, {breakpointBands = ['ndvi']} = {}) => ({
    id: ID,
    type,
    title: 'Recipe',
    model: {
        aoi: {type: 'RECIPE', id: 'aoi-recipe'},
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, breakpointBands, classification: CLASSIFICATION},
        options: {corrections: ['SR']}
    },
    ui: {}
})

// A Landsat mosaic, described from its configuration: a Classification over it needs no observation.
const MOSAIC = {
    id: 'mosaic-1',
    type: 'MOSAIC',
    model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
}

// A Classification over the mosaic, its classifier reading the features given, trainable: a classified breakpoint trains
// it, so it stores points.
const classificationOver = (included, classifier = {type: 'RANDOM_FOREST'}) => ({
    id: CLASSIFICATION,
    type: 'CLASSIFICATION',
    model: {
        inputImagery: {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: MOSAIC.id, bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', included}]}]},
        legend: {entries: [{value: 1}, {value: 2}]},
        trainingData: {dataSets: [{dataSetId: 'collected', type: 'COLLECTED', referenceData: [{x: 1, y: 1, class: 1}, {x: 2, y: 2, class: 2}]}]},
        classifier
    }
})

const chartButton = () => container.querySelector('button[class*=mainButton]')

const editBreakpointBands = breakpointBands => act(() => actionBuilder('EDIT_BREAKPOINT_BANDS')
    .set(['process.loadedRecipes', ID, 'model.sources.breakpointBands'], breakpointBands)
    .dispatch())

const holdClassification = classification => act(() => actionBuilder('HOLD_CLASSIFICATION')
    .set(['process.loadedRecipes', CLASSIFICATION], classification)
    .dispatch())

// A map that says whether a click is being listened for, and whether it is in the chart's interaction mode.
const mapOf = () => {
    const map = {listening: false, interacting: false, getZoom: () => 1, setView: () => {}}
    map.addOneShotClickListener = () => {
        map.listening = true
        return {remove: () => map.listening = false}
    }
    map.enterInteractionMode = () => {
        map.interacting = true
        return {remove: () => map.interacting = false}
    }
    return map
}

const render = (type, classification, {operations = OPERATIONS[type], breakpointBands} = {}) => {
    const recipe = recipeOf(type, {breakpointBands})
    const map = mapOf()
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {
            loadedRecipes: Object.fromEntries([recipe, classification, MOSAIC].filter(Boolean).map(record => [record.id, record])),
            tabs: [{id: recipe.id}],
            recipes: []
        }
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <MapContext map={map}>
                <Recipe id={recipe.id}>
                    <EventShield>
                        <PortalContainer/>
                        <PortalContainer id='toolbar'/>
                        <PortalContext id='toolbar'>
                            <Toolbar vertical placement='top-right'>
                                <ChartPixelButton operations={operations} onPixelSelected={() => {}}/>
                            </Toolbar>
                        </PortalContext>
                    </EventShield>
                </Recipe>
            </MapContext>
        </Provider>
    ))
    return {map, store}
}
