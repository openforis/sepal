import _ from 'lodash'
import {act, useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, Subject} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import {MapLayerSourceContext} from '~/app/home/body/process/mapLayerSourceContext'
import {Areas} from '~/app/home/body/process/mapLayout/areas'
import areaStyles from '~/app/home/body/process/mapLayout/areas.module.css'
import {ImageLayerSources} from '~/app/home/body/process/mapLayout/imageLayerSources'
import layerStyles from '~/app/home/body/process/mapLayout/imageLayerSources.module.css'
import {initializeLayers} from '~/app/home/body/process/recipe/map/recipeImageLayerSource'
import masking from '~/app/home/body/process/recipe/masking/masking'
import {ImageToMask} from '~/app/home/body/process/recipe/masking/panels/inputImage/imageToMask'
import * as recipeInput from '~/app/home/body/process/recipe/sources/recipeInput'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import crudItemStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import * as tooltip from '~/widget/tooltip'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// A Masking recipe's layout, its Layers list and map areas over a real store, beside its real image-to-mask panel: an
// image the recipe reads is listed as derived from its input, dragged onto the map, and kept there once the panel
// applies another image, and once the recipe is saved and reopened. The recipe picker is replaced by one choosing a
// listed recipe and reporting its bands.

stubMessages(key => Array.isArray(key) ? key.join('.') : key)
stubPanelApi(() => ({
    recipe: {load$: () => NEVER, loadAll$: () => of(LISTING), save$: () => NEVER}
}))
stubPanelFunctions(recipeInput, {
    RecipeInput: ({input, onBandsLoaded}) => {
        useEffect(() => {
            input.value && onBandsLoaded({recipe: {id: input.value, type: 'MOSAIC', model: {}}, bandNames: ['red']})
        }, [input.value])
        return <button type='button' onClick={() => input.set(REPLACEMENT)}>choose {REPLACEMENT}</button>
    }
})
// A tooltip's text is rendered where it is attached, to be read without hovering.
stubPanelFunctions(tooltip, {
    Tooltip: ({msg, children}) => typeof msg === 'string'
        ? <span data-tooltip={msg}>{children}</span>
        : children
})

const OPTICAL = 'optical-1'
const MASK = 'mask-1'
const REPLACEMENT = 'optical-2'
const LISTING = [{id: OPTICAL, name: 'optical'}, {id: MASK, name: 'mask'}, {id: REPLACEMENT, name: 'optical 2'}]

registerPanelRecipeTypes(() => [masking()])
const resolveSource = createImageLayerSourceResolver(() => undefined)

let root, container, store

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('an image a Masking recipe reads, given a map area', () => {
    it('stays there, styled as it was, once another image is applied, saved and reopened', async () => {
        const sourceDrag$ = await open(MASKING)
        expect(rows()).toEqual(['optical', 'mask'])

        await dragOntoMap(sourceDrag$, OPTICAL)
        await style(OPTICAL)
        const layers = recipe().layers

        await openPanel(MASKING.id, 'imageToMask')
        await click(`choose ${REPLACEMENT}`)
        await click('button.apply')

        expect(recipe().model.imageToMask.id).toBe(REPLACEMENT)
        expect(recipe().layers).toEqual(layers)
        expect(rows()).toEqual(['optical 2', 'mask', 'optical'])

        await open(savedAndReopened())

        expect(rows()).toEqual(['optical 2', 'mask', 'optical'])
        expect(rowTooltip('optical')).toBe('map.layout.legacySource')
        expect(shownOnMap()).toBe('optical')
        expect(recipe().layers.areas.center.imageLayer).toEqual(layers.areas.center.imageLayer)
        expect(recipe().layers.userDefinedVisualizations).toEqual(layers.userDefinedVisualizations)
    })
})

// As the Masking it was created as: its area shows the recipe itself.
const MASKING = {
    id: 'masking-1',
    type: 'MASKING',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: OPTICAL, bands: ['red'], visualizations: []},
        imageMask: {type: 'RECIPE_REF', id: MASK, bands: ['red'], visualizations: []}
    }
}

// The layout and the panel, mounted as the recipe opens: its saved layers kept, its own sources added.
const open = async model => {
    await act(async () => root?.unmount())
    const sourceDrag$ = new Subject()
    store = createStore(
        (state = {
            dimensions: {width: 1024, height: 768},
            process: {loadedRecipes: {[model.id]: model}, recipes: LISTING, folders: [], tabs: []}
        }, action) => action.reduce ? action.reduce(state) : state
    )
    installStore(store)
    initializeLayers({recipeId: model.id, savedLayers: model.layers})
    container?.remove()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <MapLayerSourceContext.Provider value={resolveSource}>
            <Provider store={store}>
                <PortalContainer/>
                <PortalContainer id='test-portal'/>
                <PortalContext id='test-portal'>
                    <EventShield>
                        <SourceRuntimeProvider>
                            <PanelRecipe id={model.id}>
                                <ImageLayerSources/>
                                <Areas sourceDrag$={sourceDrag$}/>
                                <ImageToMask/>
                            </PanelRecipe>
                        </SourceRuntimeProvider>
                    </EventShield>
                </PortalContext>
            </Provider>
        </MapLayerSourceContext.Provider>
    ))
    return sourceDrag$
}

// A source's row dragged over the areas and released, as Layers emits the drag: the only area there is takes it.
const dragOntoMap = async (sourceDrag$, sourceId) => {
    const value = {id: `area-${sourceId}`, imageLayer: {sourceId}, featureLayers: []}
    await act(async () => document.querySelector(`.${areaStyles.container}`).dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
    await act(() => new Promise(resolve => setTimeout(resolve, 150)))
    for (const event of [{dragging: true, value}, {coords: {x: 0, y: 0}}, {coords: {x: 1, y: 1}}, {dragging: false}]) {
        await act(async () => sourceDrag$.next(event))
    }
}

// A style made for the source in the area, as the layer's style menu saves one.
const style = sourceId => act(async () => store.dispatch({
    type: 'STYLE_SOURCE',
    reduce: state => _.set(_.cloneDeep(state), ['process', 'loadedRecipes', MASKING.id, 'layers', 'userDefinedVisualizations', sourceId],
        [{id: 'v-1', type: 'rgb', bands: ['red', 'green', 'blue'], userDefined: true}])
}))

const click = label => act(async () => {
    const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === label)
    expect(button, `no button labelled ${label}`).toBeDefined()
    button.click()
})

const recipe = () => store.getState().process.loadedRecipes[MASKING.id]

// What saving keeps of the recipe - everything but its view state - read back as a recipe opens.
const savedAndReopened = () => JSON.parse(JSON.stringify(_.omit(recipe(), ['ui'])))

// The image sources Layers lists that show a listed recipe, by the description each shows.
const rows = () => sourceRows()
    .map(row => description(row))
    .filter(name => LISTING.some(listed => listed.name === name))

const rowTooltip = name => sourceRows()
    .find(row => description(row) === name)
    ?.querySelector('[data-tooltip]')?.dataset.tooltip

const shownOnMap = () => description(document.querySelector(`.${areaStyles.areaContent}`))

const sourceRows = () => [...document.querySelectorAll(`.${layerStyles.imageSource}, .${layerStyles.removableImageSource}`)]

const description = element => element?.querySelector(`.${crudItemStyles.description}`)?.textContent
