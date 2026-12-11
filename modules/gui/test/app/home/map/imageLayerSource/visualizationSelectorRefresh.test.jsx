import {act, useReducer} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {Observable, of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import bandMath from '~/app/home/body/process/recipe/bandMath/bandMath'
import {BandMathImageLayer} from '~/app/home/body/process/recipe/bandMath/bandMathImageLayer'
import {RecipeImageLayer} from '~/app/home/body/process/recipe/map/recipeImageLayer'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {VisualizationSelector} from '~/app/home/map/imageLayerSource/visualizationSelector'
import * as previewModule from '~/app/home/map/layer/earthEngineImageLayer'
import {LayerSourceStatus} from '~/app/home/map/layerSourceStatus'
import {MapAreaContext} from '~/app/home/map/mapAreaContext'
import * as mapAreaLayout from '~/app/home/map/mapAreaLayout'
import {select} from '~/store'
import {withActivatable} from '~/widget/activation/activatable'
import * as comboModule from '~/widget/combo'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer} from '~/widget/portal'
import {TabContext} from '~/widget/tabs/tabContext'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// What a recipe layer's visualization selector shows as chosen while the layer's bands are read again, and once they
// are. A Band Math recipe on another recipe's map, over a real store, source runtime, layer, selector and Combo; only map
// placement is left out, and Earth Engine answers each observation of the Band Math image when a test says so.

const earthEngine = {observations: []}

stubPanelApi(() => ({
    gee: {
        bands$: () => new Observable(subscriber => {
            earthEngine.observations.push(subscriber)
        }),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))})
    },
    recipe: {save$: () => new Observable(), load$: () => new Observable(), loadAll$: () => of(LISTING)}
}))
stubMessages(key => key)
stubPanelFunctions(Notifications, {error: () => {}})
stubPanelFunctions(previewModule, {
    EarthEngineImageLayer: class {
        constructor({watchedProps}) {
            this.watchedProps = watchedProps
        }
        removeFromMap() {}
    }
})
stubPanelFunctions(mapAreaLayout, {MapAreaLayout: ({form}) => form})
// The real Combo, passed what the selector gives it, so its busy indicator can be read without its styling.
const combo = {props: null}
const Combo = comboModule.Combo
stubPanelFunctions(comboModule, {Combo: props => {
    combo.props = props
    return <Combo {...props}/>
}})

registerPanelRecipeTypes(() => [bandMath()])
const recipeRendererFor = type => type === 'BAND_MATH' ? BandMathImageLayer : undefined

const HOST = 'host-1'
const SOURCE_ID = 'band-math-layer'
const PRESET = {id: 'p-red', type: 'continuous', bands: ['red'], min: [0], max: [1], palette: ['#000000', '#FFFFFF']}
const USER_DEFINED = {id: 'u-red', type: 'continuous', bands: ['red'], min: [0], max: [2], userDefined: true}

const LISTING = [
    {id: 'band-math-1', name: 'Math', type: 'BAND_MATH', revision: 1},
    {id: 'band-math-2', name: 'Other math', type: 'BAND_MATH', revision: 1},
    {id: HOST, name: 'Host', type: 'MOSAIC', revision: 1}
]

let root, container

beforeEach(() => {
    earthEngine.observations = []
    combo.props = null
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe.each([
    ['a preset', PRESET],
    ['a style the user defined', USER_DEFINED]
])('%s chosen for a layer that is refreshed', (_kind, chosen) => {
    it('stays shown while the bands are read again, the Combo busy and still the one mounted', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))
        const input = comboInput()
        expect(input.placeholder).toBe('red')

        await refresh()

        expect(earthEngine.observations.some(isWaiting)).toBe(true)
        expect(comboInput()).toBe(input)
        expect(input.placeholder).toBe('red')
        expect(combo.props.busyMessage).toBeTruthy()
        expect(combo.props.errorMessage).toBeUndefined()
        expect(combo.props.warningMessage).toBeUndefined()
    })

    it('offers nothing to edit while only its label is shown', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))

        await refresh()

        expect(editButton().disabled).toBe(true)
    })

    it('cannot be chosen again while only its label is shown', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))
        await refresh()

        await chooseOption('red')

        expect(chosenAgain).toEqual([])
    })

    it('is shown from the read once it settles, no longer busy', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))
        const input = comboInput()
        await refresh()

        await answer(scalar('red'))

        expect(comboInput()).toBe(input)
        expect(input.placeholder).toBe('red')
        expect(combo.props.busyMessage).toBeUndefined()
        expect(editButton().disabled).toBe(false)
    })

    it('is no longer shown once the read finds its band cannot be drawn', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))
        await refresh()

        await answer({name: 'red', arrayDimensions: 1})

        expect(comboInput().placeholder).not.toBe('red')
        expect(combo.props.busyMessage).toBeUndefined()
    })

    it('is no longer shown once the read fails', async () => {
        await openLayer({chosen})
        await answer(scalar('red'))
        await refresh()

        await fail(new Error('Earth Engine unavailable'))

        expect(comboInput().placeholder).not.toBe('red')
        expect(combo.props.busyMessage).toBeUndefined()
    })
})

describe('a selection changed while the bands are read again', () => {
    it('shows nothing of the one it replaced', async () => {
        await openLayer({chosen: PRESET})
        await answer(scalar('red'))
        await refresh()

        await choose({id: 'u-elsewhere', type: 'continuous', bands: ['red'], min: [0], max: [3], userDefined: true})

        expect(comboInput().placeholder).not.toBe('red')
    })
})

describe('a layer whose source is replaced', () => {
    it('shows nothing of the old source while the new one is read, then what the new one offers', async () => {
        await openLayer({chosen: PRESET})
        await answer(scalar('red'))

        await showSource('band-math-2')

        expect(comboInput().placeholder).not.toBe('red')
        await answer(scalar('crimson'))
        expect(comboInput().placeholder).toBe('crimson')
    })
})

// The selector as a recipe's own form mounts it, over a real store, recipe context, activation and Combo: what it
// offers, resolves and hands to the editor for a layer of this recipe, or of another recipe it shows.
describe('the options a layer offers', () => {
    it('are its own styles, the styles of the recipe it shows, and the presets its type derives, each apart', async () => {
        await mountSelector({own: [LOCAL_STYLE], upstream: [SOURCE_STYLE]})

        expect(offered()).toEqual([[OWN, ['v-local']], [INHERITED, ['v-ratio']], ['presets', ['p-vvvh']]])
    })

    it('are those of this recipe alone when the layer shows the recipe it belongs to', async () => {
        await mountSelector({own: [LOCAL_STYLE], upstream: [SOURCE_STYLE], showing: HOST})

        expect(offered()).toEqual([[OWN, ['v-local']], ['presets', ['p-vvvh']]])
    })

    it('are what the layer has, without failing, when the recipe it shows is not in the session', async () => {
        await mountSelector({showing: 'not-loaded'})

        expect(offered()).toEqual([[OWN, []], ['presets', ['p-vvvh']]])
    })

    it('stop including a style deleted on the source after the layer was rendered, leaving a selection naming it unresolved', async () => {
        await mountSelector({upstream: [SOURCE_STYLE], selected: INHERITED_SELECTION})
        expect(offered()).toContainEqual([INHERITED, ['v-ratio']])
        expect(combo.props.value).toBe('v-ratio')

        await setUpstream([])

        expect(offered().some(([label]) => label === INHERITED)).toBe(false)
        expect(combo.props.value).toBeUndefined()
    })

    // Copies made by earlier versions carry the identity of the style they were copied from; offered in both groups,
    // one value would appear twice and whichever resolves first would decide whether it can be edited.
    describe('when a local copy shares an upstream identity', () => {
        const copied = {...SOURCE_STYLE}

        it('offer it once, as the local style, leaving the source\'s other styles inherited', async () => {
            const other = {id: 'v-other', bands: ['ratio'], type: 'continuous', userDefined: true}

            await mountSelector({own: [copied], upstream: [SOURCE_STYLE, other]})

            expect(offered()).toEqual([[OWN, ['v-ratio']], [INHERITED, ['v-other']], ['presets', ['p-vvvh']]])
        })

        it('resolve a selection naming it to the local style, which can be edited and removed', async () => {
            await mountSelector({own: [copied], upstream: [SOURCE_STYLE], selected: copied})

            expect(combo.props.value).toBe('v-ratio')
            expect(control('edit').icon).toBe('edit')
            expect(control('remove').disabled).toBe(false)
        })
    })
})

// The renderer rejects a style over a band that is gone, and one over an array band has no single value per pixel to
// colour. Which bands those are is visualizationMatching's rule; here the selector must apply it to every group.
describe('a style the renderer could not draw', () => {
    it('is withheld from the styles of any owner, without being taken off the source or the recipe', async () => {
        const gone = {id: 'v-gone', bands: ['absent'], userDefined: true}

        await mountSelector({own: [LOCAL_STYLE, gone], upstream: [SOURCE_STYLE], bands: {VV: SCALAR, VH: SCALAR}})

        expect(offered()).toEqual([[OWN, ['v-local']], ['presets', ['p-vvvh']]])
        expect(storedStyles(HOST)).toEqual([LOCAL_STYLE, gone])
        expect(storedStyles('band-math-1')).toEqual([SOURCE_STYLE])
    })

    it('is withheld from the presets its type derives', async () => {
        await mountSelector({bands: {ratio: SCALAR}})

        expect(offered()).toEqual([[OWN, []], ['presets', []]])
    })

    it('is offered again when its band returns', async () => {
        await mountSelector({upstream: [SOURCE_STYLE], bands: {VV: SCALAR, VH: SCALAR}})
        expect(offered().some(([label]) => label === INHERITED)).toBe(false)

        await setBands(DESCRIBED_BANDS)

        expect(offered()).toContainEqual([INHERITED, ['v-ratio']])
    })

    it.each([null, {}])('offers no style when the layer gives no band answer (%j)', async bands => {
        await mountSelector({own: [LOCAL_STYLE], upstream: [SOURCE_STYLE], bands})

        expect(offered()).toEqual([[OWN, []], ['presets', []]])
    })
})

describe('a selection', () => {
    it('resolves a style over the same bands as another to the one it names, not the first', async () => {
        const first = {id: 'v-red', bands: ['ndvi'], type: 'continuous', palette: ['#100', '#200']}
        const second = {id: 'v-red-2', bands: ['ndvi'], type: 'continuous', palette: ['#300', '#400']}

        await mountSelector({presets: [first, second], bands: {ndvi: SCALAR}, selected: second})

        expect(combo.props.value).toBe(second.id)
    })

    it('without an identity resolves to the preset over the same bands, which can be cloned', async () => {
        const preset = {bands: ['ndvi'], type: 'continuous'}

        await mountSelector({presets: [preset], bands: {ndvi: SCALAR}, selected: {bands: ['ndvi']}})

        expect(combo.props.value).toBe('ndvi')
        expect(control('edit').disabled).toBe(false)
    })

    it('that no option holds resolves to nothing, offering neither editing nor presentation', async () => {
        await mountSelector({own: [LOCAL_STYLE], selected: {bands: ['gone']}, withPalette: true})

        expect(combo.props.value).toBeUndefined()
        expect(control('edit').disabled).toBe(true)
        expect(control('remove').disabled).toBe(true)
        expect(presentationToggle()).toBeNull()
    })

    it('naming a user-defined style that has been filtered out resolves to nothing', async () => {
        await mountSelector({own: [{...LOCAL_STYLE, bands: ['absent']}], selected: LOCAL_STYLE, withPalette: true})

        expect(combo.props.value).toBeUndefined()
        expect(presentationToggle()).toBeNull()
    })

    it('of a preset is offered a clone and the presentation toggle, but no removal', async () => {
        await mountSelector({selected: SOURCE_PRESET, withPalette: true})

        expect(control('edit').icon).toBe('clone')
        expect(control('edit').disabled).toBe(false)
        expect(control('remove').disabled).toBe(true)
        expect(presentationToggle()).not.toBeNull()
    })

    it('of a style the user defined is offered an edit, a removal and the presentation toggle', async () => {
        await mountSelector({own: [LOCAL_STYLE], selected: LOCAL_STYLE, withPalette: true})

        expect(control('edit').icon).toBe('edit')
        expect(control('remove').disabled).toBe(false)
        expect(presentationToggle()).not.toBeNull()
    })

    it('of a style inherited from the recipe shown is offered a clone, without removal', async () => {
        await mountSelector({upstream: [SOURCE_STYLE], selected: INHERITED_SELECTION})

        expect(combo.props.value).toBe('v-ratio')
        expect(control('edit').icon).toBe('clone')
        expect(control('remove').disabled).toBe(true)
    })
})

// The editor asks nothing about bands itself. It opens on what this layer's answer holds and the arguments naming
// the product the layer shows, captured together - so it can only open once those bands are known.
describe('opening the visualization editor', () => {
    it('captures the recipe, the bands this layer’s answer holds and the product it shows', async () => {
        await mountSelector({
            bands: {count: SCALAR},
            layerConfig: {visualizationType: 'COUNT', visParams: {id: 'v-count', bands: ['count']}}
        })

        await click(control('add').element)

        expect(editorOpened()).toEqual({
            recipe: expect.objectContaining({id: HOST}),
            imageLayerSourceId: SELECTOR_SOURCE,
            bands: ['count'],
            productArgs: {visualizationType: 'COUNT'},
            visParams: undefined
        })
    })

    it('edits a style the user defined as it is', async () => {
        await mountSelector({own: [LOCAL_STYLE], selected: LOCAL_STYLE})

        await click(control('edit').element)

        expect(editorOpened().visParams).toEqual(LOCAL_STYLE)
    })

    it('clones any other under an identity of its own, with the bands of the layer', async () => {
        await mountSelector({selected: SOURCE_PRESET})

        await click(control('edit').element)

        expect(editorOpened()).toMatchObject({
            visParams: {...SOURCE_PRESET, id: expect.any(String)},
            imageLayerSourceId: SELECTOR_SOURCE,
            bands: ['ratio', 'VV', 'VH']
        })
        expect(editorOpened().visParams.id).not.toBe(SOURCE_PRESET.id)
    })

    it.each([null, {}])('is not offered while no band is known (%j)', async bands => {
        await mountSelector({bands})

        expect(control('add').disabled).toBe(true)
    })
})

const INHERITED = 'map.visualizationSelector.inherited.label'
const OWN = 'map.visualizationSelector.userDefined.label'
const SELECTOR_SOURCE = 'this-recipe'
const SCALAR = {dataType: {arrayDimensions: 0}}
const DESCRIBED_BANDS = {ratio: SCALAR, VV: SCALAR, VH: SCALAR}
const SOURCE_STYLE = {id: 'v-ratio', bands: ['ratio'], type: 'continuous', userDefined: true}
const INHERITED_SELECTION = {...SOURCE_STYLE, userDefined: undefined}
const LOCAL_STYLE = {id: 'v-local', bands: ['VV'], type: 'continuous', userDefined: true}
const SOURCE_PRESET = {id: 'p-vvvh', bands: ['VV', 'VH'], type: 'rgb'}

// What is open of the editor is what the activation handed it, recorded by an editor that renders nothing. The
// Map Area menu the selector dismisses on opening it is an activatable too, so it has to exist.
let editor

const EditorProbe = withActivatable({id: 'visParams-main', policy: () => ({_: 'allow'}), alwaysAllow: true})(({activatable}) => {
    const {recipe, imageLayerSourceId, bands, productArgs, visParams} = activatable
    editor = {recipe, imageLayerSourceId, bands, productArgs, visParams}
    return null
})

const MenuProbe = withActivatable({id: 'mapAreaMenu-main', policy: () => ({_: 'allow'}), alwaysAllow: true})(() => null)

let selectorProps, rerenderSelector

const SelectorHost = () => {
    const [, update] = useReducer(count => count + 1, 0)
    rerenderSelector = update
    return (
        <LayerSourceStatus status={{}}>
            <VisualizationSelector {...selectorProps}/>
        </LayerSourceStatus>
    )
}

async function mountSelector({
    own = [], upstream = [], showing = 'band-math-1', bands = DESCRIBED_BANDS, presets = [SOURCE_PRESET],
    selected, layerConfig = {}, withPalette = false
} = {}) {
    editor = null
    const initialState = {
        process: {
            loadedRecipes: {
                'band-math-1': {id: 'band-math-1', type: 'BAND_MATH', layers: {userDefinedVisualizations: {[SELECTOR_SOURCE]: upstream}}},
                [HOST]: {
                    id: HOST, type: 'MOSAIC', revision: 1, model: {},
                    ui: {initialized: true, featureLayerSources: withPalette ? [{id: 'palette', type: 'Palette'}] : []},
                    layers: {
                        userDefinedVisualizations: {[SELECTOR_SOURCE]: own},
                        areas: {main: {
                            imageLayer: {sourceId: SELECTOR_SOURCE, layerConfig},
                            featureLayers: withPalette ? [{sourceId: 'palette'}] : []
                        }}
                    }
                }
            },
            recipes: LISTING,
            saveStates: {},
            tabs: [{id: HOST}]
        },
        dimensions: {width: 1024, height: 768}
    }
    selectorProps = {
        source: {id: SELECTOR_SOURCE, type: 'Recipe', sourceConfig: {recipeId: showing}},
        recipe: initialState.process.loadedRecipes[HOST],
        availableBands: bands,
        presetOptions: [{label: 'presets', options: presets.map(visParams => ({value: visParams.id || visParams.bands.join(','), label: visParams.bands.join(', '), visParams}))}],
        selectedVisParams: selected
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    mapArea = {area: 'main', updateLayerConfig: () => {}}
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <PortalContainer/>
            <EventShield>
                <Recipe id={HOST}>
                    <TabContext id={HOST} busyIn$={new Subject()} busyOut$={new Subject()}>
                        <MapAreaContext mapArea={mapArea}>
                            <EditorProbe/>
                            <MenuProbe/>
                            <SelectorHost/>
                        </MapAreaContext>
                    </TabContext>
                </Recipe>
            </EventShield>
        </Provider>
    ))
    await settled()
}

async function setBands(bands) {
    selectorProps = {...selectorProps, availableBands: bands}
    await act(async () => rerenderSelector())
    await settled()
}

async function setUpstream(styles) {
    await act(async () => actionBuilder('SET_UPSTREAM_STYLES')
        .set(['process.loadedRecipes', 'band-math-1', 'layers.userDefinedVisualizations', SELECTOR_SOURCE], styles)
        .dispatch())
    await settled()
}

const offered = () => combo.props.options.map(({label, options}) => [label, options.map(({value}) => value)])

// A label button of the selector, as the Combo was given it, and the element the user would click.
const control = key => {
    const {props} = combo.props.labelButtons.find(button => button.key === key)
    return {...props, element: container.querySelector(`[data-icon="${{add: 'plus', edit: props.icon === 'edit' ? 'pen-to-square' : props.icon}[key]}"]`)?.closest('button')}
}

const presentationToggle = () => [...container.querySelectorAll('button')]
    .find(button => button.textContent === 'featureLayerSources.Palette.type') ?? null

const editorOpened = () => editor

const storedStyles = recipeId => select(['process.loadedRecipes', recipeId, 'layers.userDefinedVisualizations', SELECTOR_SOURCE])

async function click(element) {
    await act(async () => element.click())
    await settled()
}

const scalar = name => ({name, arrayDimensions: 0})

const isWaiting = subscriber => !subscriber.closed

const comboInput = () => container.querySelector('input')

// The edit control the selector gives the Combo's label.
const editButton = () => combo.props.labelButtons.find(({key}) => key === 'edit').props

// One input asset, its style over `red` offered as a preset, output under `outputName`.
const bandMathRecipe = (id, outputName) => {
    const input = {
        imageId: 'img-1', name: 'i1', type: 'ASSET', id: 'users/x/image',
        includedBands: [{id: 'red-id', name: 'red'}], visualizations: [PRESET]
    }
    return {
        id,
        type: 'BAND_MATH',
        revision: 1,
        ui: {initialized: true},
        model: {
            inputImagery: {images: [input]},
            calculations: {calculations: []},
            outputBands: {outputImages: [{...input, outputBands: [{id: 'red-id', name: 'red', defaultOutputName: outputName}]}]}
        }
    }
}

let hostRecipe, mapArea, source, chosenVisParams, chosenAgain

async function openLayer({chosen}) {
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: {
                'band-math-1': bandMathRecipe('band-math-1', 'red'),
                'band-math-2': bandMathRecipe('band-math-2', 'crimson'),
                [HOST]: {
                    id: HOST, type: 'MOSAIC', revision: 1, model: {}, ui: {initialized: true},
                    layers: {
                        userDefinedVisualizations: {[SOURCE_ID]: [USER_DEFINED]},
                        areas: {main: {imageLayer: {sourceId: SOURCE_ID}, featureLayers: []}}
                    }
                }
            },
            recipes: LISTING,
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: [],
            tabs: [{id: HOST}]
        },
        assets: {user: [], other: []},
        dimensions: {width: 1024, height: 768}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    hostRecipe = initialState.process.loadedRecipes[HOST]
    chosenAgain = []
    mapArea = {area: 'main', updateLayerConfig: config => chosenAgain.push(config)}
    source = {id: SOURCE_ID, type: 'Recipe', sourceConfig: {recipeId: 'band-math-1'}}
    chosenVisParams = chosen
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <PortalContainer/>
                <EventShield>
                    <Recipe id={HOST}>
                        <TabContext id={HOST} busyIn$={new Subject()} busyOut$={new Subject()}>
                            <MapAreaContext mapArea={mapArea}>
                                <Layer/>
                            </MapAreaContext>
                        </TabContext>
                    </Recipe>
                </EventShield>
            </SourceRuntimeProvider>
        </Provider>
    ))
    await settled()
}

let rerender = null

const Layer = () => {
    const [, update] = useReducer(count => count + 1, 0)
    rerender = update
    return (
        <RecipeImageLayer
            recipeRendererFor={recipeRendererFor}
            currentRecipe={hostRecipe}
            source={source}
            layerConfig={{visParams: chosenVisParams}}
            map={{}}/>
    )
}

// The layer's saved selection, changed from elsewhere.
async function choose(visParams) {
    chosenVisParams = visParams
    await act(async () => rerender())
    await settled()
}

async function showSource(recipeId) {
    source = {...source, sourceConfig: {recipeId}}
    await act(async () => rerender())
    await settled()
}

// Opens the Combo and clicks the option labelled so, if it offers one.
async function chooseOption(label) {
    await act(async () => comboInput().click())
    const option = [...container.querySelectorAll('li')]
        .map(item => item.firstElementChild)
        .find(element => element?.textContent === label)
    expect(option).toBeDefined()
    await act(async () => option.click())
    await settled()
}

async function refresh() {
    await act(async () => container.querySelector('[data-icon="rotate"]').closest('button').click())
    await settled()
}

// Every observation of the Band Math image still waiting answers with these bands.
async function answer(...bands) {
    await act(async () => earthEngine.observations.filter(isWaiting).forEach(subscriber => {
        subscriber.next(bands)
        subscriber.complete()
    }))
    await settled()
}

async function fail(error) {
    await act(async () => earthEngine.observations.filter(isWaiting).forEach(subscriber => subscriber.error(error)))
    await settled()
}

async function settled() {
    for (let i = 0; i < 5; i++) {
        await act(async () => {})
    }
}
