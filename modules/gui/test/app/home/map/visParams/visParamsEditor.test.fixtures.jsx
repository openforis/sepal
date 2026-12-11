import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {Observable, Subject} from 'rxjs'
import {afterAll, afterEach, beforeAll, beforeEach, expect} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {productArgs} from '~/app/home/body/process/recipe/outputs/layerProduct'
import {Recipe, recipeActivationPath} from '~/app/home/body/process/recipeContext'
import {MapContext} from '~/app/home/map/mapContext'
import {VisParamsPanel} from '~/app/home/map/visParams/visParamsPanel'
import {select} from '~/store'
import {activateIn} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import * as portalModule from '~/widget/portal'
import * as tooltipModule from '~/widget/tooltip'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The visualization editor as the map opens it: the real panel, form, activation, recipe context and store, one editor
// per area each over its own recipe. Earth Engine answers histograms and distinct values when a test says so, and the
// map is a fixed set of bounds. Panels and option lists render where they are declared, and a tooltip's text where it is
// attached, so each editor's controls are found inside its own area.

export const SOURCE = 'this-recipe'
export const BOUNDS = [[0, 0], [1, 1]]

export const earthEngine = {histograms: [], distinctValues: []}

// Registered where it is called, for the file that calls it.
export const stubVisParamsEditorDependencies = () => {
    stubPanelApi(() => {
        const requested = requests => args => {
            const answer$ = new Subject()
            requests.push({args, answer$})
            return answer$
        }
        return {
            gee: {
                histogram$: requested(earthEngine.histograms),
                distinctBandValues$: requested(earthEngine.distinctValues)
            },
            recipe: {save$: () => new Observable(), load$: () => new Observable()}
        }
    })
    stubMessages((key, values) => [[key].flat().join('.'), ...!values || !Object.keys(values).length ? [] : [JSON.stringify(values)]].join(' '))
    stubPanelFunctions(Notifications, {error: () => {}, warning: () => {}})
    stubPanelFunctions(portalModule, {Portal: ({children}) => children, PortalContainer: () => null})
    stubPanelFunctions(tooltipModule, {
        Tooltip: ({msg, disabled, children}) => msg && !disabled && typeof msg !== 'function'
            ? <span data-tooltip={JSON.stringify([msg].flat().filter(text => typeof text === 'string'))}>{children}</span>
            : children
    })
    let actEnvironment
    beforeAll(() => {
        actEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT
        globalThis.IS_REACT_ACT_ENVIRONMENT = true
    })
    afterAll(() => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = actEnvironment
    })
}

let root, container, areas

// `recipes` are loaded in the store; `shown` names, per area, the recipe whose editor it holds.
export const mountVisParamsEditors = async ({recipes, shown, applied = []}) => {
    earthEngine.histograms.length = 0
    earthEngine.distinctValues.length = 0
    areas = shown
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: Object.fromEntries(recipes.map(recipe => [recipe.id, recipe])),
            recipes: [], saveStates: {}, projects: [], tabs: recipes.map(({id}) => ({id}))
        },
        dimensions: {width: 1024, height: 768}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <MapContext map={{getBounds: () => BOUNDS}}>
                    {Object.entries(areas).map(([area, {recipeId}]) =>
                        <div key={area} data-area={area}>
                            <Recipe id={recipeId}>
                                <VisParamsPanel area={area} updateLayerConfig={config => applied.push({area, config})}/>
                            </Recipe>
                        </div>
                    )}
                </MapContext>
            </EventShield>
        </Provider>
    ))
    await settled()
}

export const unmountVisParamsEditors = async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
}

// Mounted per test, torn down after it.
export const visParamsEditorLifecycle = mount => {
    beforeEach(mount)
    afterEach(unmountVisParamsEditors)
}

// The editor of an area, opened as its selector opens it: adding a style, or editing the one given.
export async function openEditor(area, {visParams, bands: offered} = {}) {
    await closeEditor(area)
    const {recipeId, bands} = areas[area]
    const recipe = select(['process.loadedRecipes', recipeId])
    const layerConfig = recipe.layers.areas[area].imageLayer.layerConfig
    await act(async () => {
        expect(activateIn(editorPath(recipeId), editorId(area), {
            recipe, imageLayerSourceId: SOURCE, bands: offered || bands, productArgs: productArgs(recipe, layerConfig), visParams
        })).toBe(true)
    })
    await settled()
}

export async function closeEditor(area) {
    await act(async () => actionBuilder('DEACTIVATE')
        .assign([...editorPath(areas[area].recipeId), 'activatables', editorId(area)], {active: false, justActivated: false})
        .dispatch())
}

export const field = (area, label, index = 0) => panelOf(area).querySelectorAll(`[data-label="${label}"]`)[index]

export const button = (area, label) => [...panelOf(area).querySelectorAll('button')]
    .find(element => element.textContent === label || element.querySelector(`[data-icon="${label}"]`))

// The option of the legend's Add menu labelled so.
export async function chooseLoadMenuOption(area, label) {
    await click(button(area, 'button.add').parentElement.querySelectorAll('button')[1])
    const option = [...panelOf(area).querySelectorAll('li')]
        .map(item => item.firstElementChild)
        .find(element => element?.textContent === label)
    await click(option)
}

export async function click(element) {
    expect(element).toBeDefined()
    await act(async () => element.click())
    await settled()
}

export const isOpen = area => panelOf(area).childElementCount > 0

export const panelOf = area => container.querySelector(`[data-area="${area}"]`)

// What the area shows, changed from elsewhere as its layer form or recipe would.
export async function showLayer(area, imageLayer) {
    await act(async () => actionBuilder('SHOW_LAYER')
        .set(['process.loadedRecipes', areas[area].recipeId, 'layers.areas', area, 'imageLayer'], imageLayer)
        .dispatch())
    await settled()
}

export async function settled() {
    for (let i = 0; i < 5; i++) {
        await act(async () => {})
    }
}

const editorId = area => `visParams-${area}`

const editorPath = recipeId => recipeActivationPath(['activation'], recipeId)
