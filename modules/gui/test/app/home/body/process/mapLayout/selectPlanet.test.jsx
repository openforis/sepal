import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {SelectPlanet} from '~/app/home/body/process/mapLayout/selectPlanet'
import {Recipe, recipeActivationPath} from '~/app/home/body/process/recipeContext'
import {activateIn} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Editing a saved layer source through its form: what reaches the recipe's layers, and when. The panel, activation and
// form are real; the Planet service is not asked, since the source's key is already validated.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const OWNER = 'owner'

let root, container, store

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

describe('editing a Planet layer source', () => {
    it('changes nothing by opening the form', async () => {
        const layers = await show()

        expect(savedLayers()).toBe(layers)
        expect(formOpen()).toBe(true)
    })

    it('changes nothing when cancelled after editing, closing the form', async () => {
        const layers = await show()
        await type('description', 'Renamed')

        await click('button.cancel')

        expect(savedLayers()).toBe(layers)
        expect(formOpen()).toBe(false)
    })

    it('updates the source in place on Apply, keeping its identity and every area showing it', async () => {
        const layers = await show()
        await type('description', 'Renamed')

        await click('button.apply')

        expect(savedLayers().additionalImageLayerSources).toEqual([
            {id: 'planet-1', type: 'Planet', sourceConfig: {description: 'Renamed', planetApiKey: 'key-1'}}
        ])
        expect(savedLayers().areas).toEqual(layers.areas)
        expect(formOpen()).toBe(false)
    })
})

const savedLayers = () => store.getState().process.loadedRecipes[OWNER].layers

const formOpen = () => document.body.textContent.includes('map.layout.editImageLayerSource.types.Planet.description')

const type = (name, value) => act(async () => {
    const input = document.body.querySelector(`input[name="${name}"]`)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', {bubbles: true}))
})

const click = label => act(async () => [...document.body.querySelectorAll('button')]
    .find(button => button.textContent === label).click())

const show = async () => {
    const source = {id: 'planet-1', type: 'Planet', sourceConfig: {description: 'Planet', planetApiKey: 'key-1'}}
    const layers = {
        additionalImageLayerSources: [source],
        additionalFeatureLayerSources: [],
        areas: {
            left: {id: 'area-l', imageLayer: {sourceId: 'planet-1', layerConfig: {bands: 'rgb', urlTemplate: 'https://tiles/x'}}, featureLayers: []},
            right: {id: 'area-r', imageLayer: {sourceId: 'planet-1', layerConfig: {bands: 'cir', urlTemplate: 'https://tiles/y'}}, featureLayers: []}
        }
    }
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {
            loadedRecipes: {[OWNER]: {id: OWNER, type: 'MOSAIC', model: {}, layers, ui: {}}},
            recipes: [],
            folders: [],
            saveStates: {},
            tabs: [{id: OWNER}]
        }
    }
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <Recipe id={OWNER}>
                    <SelectPlanet/>
                </Recipe>
            </EventShield>
        </Provider>
    ))
    await act(async () => {
        expect(activateIn(recipeActivationPath(['activation'], OWNER), 'selectPlanet', {source})).toBe(true)
    })
    return layers
}
