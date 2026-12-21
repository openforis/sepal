import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {RecipeActions} from '~/app/home/body/process/recipe/classification/classificationRecipe'
import {DataCollectionManager, DataCollectionManagerContext} from '~/app/home/body/process/recipe/classification/dataCollectionManager'
import {ReferenceDataLayer} from '~/app/home/body/process/recipe/classification/referenceDataLayer'
import {Recipe} from '~/app/home/body/process/recipeContext'
import * as markerClustererModule from '~/app/home/map/markerClustererLayer'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import {stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The reference data layer of a map pane, on what a click during manual sampling does, over a real store and data
// collection manager. The marker layer and the map stand in for Google Maps by their one rule that matters here: a
// click on a marker reaches the marker only while markers are clickable, and otherwise reaches the map beneath it.

stubMessages(key => key)

const layers = []
stubPanelFunctions(markerClustererModule, {
    MarkerClustererLayer: class {
        constructor({id}) {
            this.id = id
            this.markers = []
            this.clickable = false
            layers.push(this)
        }

        setMarkers(markers) {
            this.markers = markers
        }

        setClickable(flag) {
            this.clickable = flag
        }

        selectMarker() {}

        deselectMarker() {}

        addMarker() {}

        updateMarker() {}

        removeMarker() {}
    }
})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
    layers.length = 0
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    disposeInstalledSessions()
})

describe('a pane mounted while sampling', () => {
    it('selects an existing sample when its marker is clicked, adding none', async () => {
        const pane = await mount({collecting: true})

        pane.clickSample(SAMPLE)

        expect(pane.point()).toMatchObject({x: SAMPLE.x, y: SAMPLE.y, 'class': SAMPLE.class})
        expect(pane.collected()).toEqual([])
    })

    it('adds a sample where the map itself is clicked', async () => {
        const pane = await mount({collecting: true})

        pane.clickMap({lat: 2, lng: 3})

        expect(pane.point()).toEqual({x: 3, y: 2})
    })
})

describe('a pane mounted while not sampling', () => {
    it('neither selects nor adds a sample when a marker is clicked', async () => {
        const pane = await mount({collecting: false})

        pane.clickSample(SAMPLE)

        expect(pane.point()).toBeNull()
        expect(pane.collected()).toEqual([])
    })

    it('selects an existing sample once sampling starts', async () => {
        const pane = await mount({collecting: false})

        await pane.setCollecting(true)
        pane.clickSample(SAMPLE)

        expect(pane.point()).toMatchObject({x: SAMPLE.x, y: SAMPLE.y, 'class': SAMPLE.class})
        expect(pane.collected()).toEqual([])
    })
})

describe('sampling turned off and on again', () => {
    it('listens to the map once while sampling, and not at all otherwise', async () => {
        const pane = await mount({collecting: true})

        await pane.setCollecting(false)

        expect(pane.mapListeners()).toBe(0)

        await pane.setCollecting(true)
        await pane.setCollecting(true)

        expect(pane.mapListeners()).toBe(1)
    })

    it('stops listening to the map when the pane goes', async () => {
        const pane = await mount({collecting: true})

        await pane.unmount()

        expect(pane.mapListeners()).toBe(0)
    })
})

const SAMPLE = {x: 10, y: 20, 'class': 1}
const RECIPE_ID = 'classification-1'

let root

const mount = async ({collecting}) => {
    const listeners = new Set()
    const map = {
        setLayer: () => {},
        removeLayer: () => {},
        addClickListener: listener => {
            const registration = {listener, remove: () => listeners.delete(registration)}
            listeners.add(registration)
            return registration
        }
    }
    const recipe = {
        id: RECIPE_ID,
        type: 'CLASSIFICATION',
        model: {
            legend: {entries: [{value: 1, color: '#000000'}]},
            trainingData: {dataSets: [
                {dataSetId: 'points', type: 'SAMPLE_CLASSIFICATION', referenceData: [SAMPLE]},
                {dataSetId: 'collected', type: 'COLLECTED', referenceData: []}
            ]}
        },
        ui: {collect: {collecting}}
    }
    const initialState = {process: {loadedRecipes: {[RECIPE_ID]: recipe}, tabs: [{id: RECIPE_ID}], recipes: []}}
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    const current = path => selectFrom(store.getState(), ['process.loadedRecipes', RECIPE_ID, path])
    const dataCollectionManager = new DataCollectionManager(RECIPE_ID)
    root = createRoot(document.createElement('div'))
    await act(async () => root.render(
        <Provider store={store}>
            <ActivationContext id='root'>
                <Recipe id={RECIPE_ID}>
                    <DataCollectionManagerContext dataCollectionManager={dataCollectionManager}>
                        <ReferenceDataLayer map={map}/>
                    </DataCollectionManagerContext>
                </Recipe>
            </ActivationContext>
        </Provider>
    ))
    const layer = layers[layers.length - 1]
    const clickMap = latLng => [...listeners].forEach(({listener}) => listener(latLng))
    return {
        point: () => current('ui.collect.point') || null,
        collected: () => current('model.trainingData.dataSets').find(({type}) => type === 'COLLECTED').referenceData
            .map(({x, y}) => ({x, y})),
        clickMap,
        clickSample: ({x, y}) => {
            const marker = layer.markers.find(marker => marker.x === x && marker.y === y)
            layer.clickable ? marker.onClick(marker) : clickMap({lat: y, lng: x})
        },
        setCollecting: collecting => act(async () => RecipeActions(RECIPE_ID).setCollecting(collecting)),
        mapListeners: () => listeners.size,
        unmount: () => act(async () => root.unmount())
    }
}
