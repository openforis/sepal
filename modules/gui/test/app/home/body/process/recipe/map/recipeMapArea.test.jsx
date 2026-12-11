import {act, useContext, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider, useSelector} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import {MapLayerSourceContext} from '~/app/home/body/process/mapLayerSourceContext'
import bandMath from '~/app/home/body/process/recipe/bandMath/bandMath'
import classification from '~/app/home/body/process/recipe/classification/classification'
import {getPreSetVisualizations as classificationPresets} from '~/app/home/body/process/recipe/classification/visualizations'
import {initializeLayers} from '~/app/home/body/process/recipe/map/recipeImageLayerSource'
import stack from '~/app/home/body/process/recipe/stack/stack'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {recipeRendererFor} from '~/app/home/body/process/recipeImageLayers'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import {withLayers} from '~/app/home/body/process/withLayers'
import * as previewModule from '~/app/home/map/layer/earthEngineImageLayer'
import {MapAreaContext} from '~/app/home/map/mapAreaContext'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {SplitContext} from '~/widget/split/splitContext'
import {TabContext} from '~/widget/tabs/tabContext'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// A recipe's own map area, as the map renders it (map.jsx): the layer source assigned to the area, the recipe's layer
// form, the shared layout and its menu. Whatever its image cannot render yet, the area keeps its menu and the overlays it
// controls; what is held is the image alone, by the shared gates (recipeImageLayer.jsx), and repairing the recipe draws
// it with the selection the area kept. Store, source runtime, activation, layout and menu are real; Earth Engine and the
// Google map are faked.

const io = {storage: null}
stubPanelApi(() => ({
    gee: {
        // Its input asset holds both bands it includes, and the image observed carries the configured output.
        bands$: ({asset}) => of((asset ? ['red', 'nir'] : ['red']).map(name => ({name, arrayDimensions: 0}))),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        // The geometry its AOI overlay draws is not the concern here: it never answers.
        recipeGeometry$: () => NEVER
    },
    recipe: {save$: request => io.storage.save$(request), load$: () => NEVER, loadAll$: () => of(LISTING)}
}))
stubMessages((key, values) => values ? `${key} ${JSON.stringify(values)}` : key)
stubPanelFunctions(Notifications, {error: () => {}})
// Constructing a preview layer is what requests a preview: the map mounts it and Earth Engine is asked for its tiles.
const previews = {constructed: []}
stubPanelFunctions(previewModule, {
    EarthEngineImageLayer: class {
        constructor({watchedProps}) {
            previews.constructed.push(this)
            this.watchedProps = watchedProps
        }
        removeFromMap() {}
    }
})

registerPanelRecipeTypes(() => [bandMath(), stack(), classification()])
const resolveSource = createImageLayerSourceResolver(recipeRendererFor)

let root, container, store

beforeEach(() => {
    previews.constructed = []
    mapped.image = null
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

it('keeps each mounted map scope\'s description and layer when its neighbor unmounts', async () => {
    await open(bandMathRecipe([OUTPUT]), STYLE, <ResolverPair/>)

    expect(container.querySelector('[aria-label="First source"] output')?.textContent).toBe('First drawing')
    expect(container.querySelector('[aria-label="Second source"] output')?.textContent).toBe('Second drawing')

    await act(async () => container.querySelector('button').click())

    expect(container.querySelector('[aria-label="First source"]')).toBeNull()
    expect(container.querySelector('[aria-label="Second source"] output')?.textContent).toBe('Second drawing')

    await act(async () => actionBuilder('CLEAR_VISUALIZATION')
        .set(['process.loadedRecipes', ID, 'layers.areas.center.imageLayer.layerConfig.visParams'], null)
        .dispatch())

    expect(container.querySelector('[aria-label="Second source"] output')?.textContent).toBe('Second drawing without style')
})

describe('a Band Math map area', () => {
    it('keeps its menu and overlays while nothing is output, requesting no preview', async () => {
        await open(bandMathRecipe([]))

        expect(menuButton()?.disabled).toBe(false)
        expect(previews.constructed).toEqual([])

        await openMenu()
        await toggleOverlay(LABELS)

        expect(overlayEnabled(LABELS)).toBe(true)
        expect(previews.constructed).toEqual([])
    })

    it('keeps its menu and selection while an output is configured wrongly, and draws once it is repaired', async () => {
        await open(bandMathRecipe([OUTPUT]))
        expect(previews.constructed).toHaveLength(1)

        await setOutputs([OUTPUT, {...OUTPUT, imageId: 'img-1', outputBands: [{...RED, id: 'copy', defaultOutputName: 'red'}]}])

        expect(menuButton()?.disabled).toBe(false)
        expect(previews.constructed).toHaveLength(1)
        expect(selectedVisualization()).toEqual(STYLE)

        await setOutputs([OUTPUT])

        expect(previews.constructed).toHaveLength(2)
        expect(selectedVisualization()).toEqual(STYLE)
    })

    it('keeps the presentation overlays it saved while its image is withdrawn, and draws them again when the image returns', async () => {
        await open(bandMathRecipe([OUTPUT]))
        await act(async () => actionBuilder('SAVE_PALETTE_CONFIG')
            .set(['process.loadedRecipes', ID, 'layers.areas.center.featureLayers'],
                savedFeatureLayers().map(entry => entry.sourceId === 'palette' ? {...entry, layerConfig: {kept: true}} : entry))
            .dispatch())
        await settled()
        const saved = savedFeatureLayers()
        expect(saved.map(({sourceId}) => sourceId)).toContain('palette')
        expect(paletteDrawn()).toBe(true)

        await setOutputs([])

        expect(mapped.image).toBeNull()
        expect(paletteDrawn()).toBe(false)
        expect(savedFeatureLayers()).toEqual(saved)

        await setOutputs([OUTPUT])

        expect(savedFeatureLayers()).toEqual(saved)
        expect(mapped.image).toBe(previews.constructed.at(-1))
        expect(paletteDrawn()).toBe(true)
    })
})

describe('a Stack map area', () => {
    it('keeps its menu and overlays while it stacks nothing, requesting no preview', async () => {
        await open({id: ID, type: 'STACK', revision: 1, ui: {initialized: true}, model: {inputImagery: {images: []}, bandNames: {bandNames: []}}})

        expect(menuButton()?.disabled).toBe(false)

        await openMenu()
        await toggleOverlay(LABELS)

        expect(overlayEnabled(LABELS)).toBe(true)
        expect(previews.constructed).toEqual([])
    })
})

// Whether a Classification's image can run is its training data's, by its points - a random forest's of two classes at
// least - as every other operation over it judges it, never what the map last counted of each class.
describe('a Classification map area', () => {
    it('keeps its menu and overlays while its points are of one class, requesting no preview, and draws once two have points', async () => {
        const recipe = classificationRecipe([point(1)])
        await open(recipe, classificationPresets(recipe)[0])

        expect(menuButton()?.disabled).toBe(false)
        await openMenu()
        await toggleOverlay(LABELS)
        expect(overlayEnabled(LABELS)).toBe(true)
        expect(previews.constructed).toEqual([])
        expect(mapped.image).toBeNull()

        await setPoints([point(1), point(2)])

        expect(previews.constructed).toHaveLength(1)
        expect(mapped.image).toBe(previews.constructed[0])
    })

    it('draws by its points alone, whatever the map last counted of each class', async () => {
        const recipe = classificationRecipe([point(1), point(2)], {collect: {countPerClass: {1: 1}}})

        await open(recipe, classificationPresets(recipe)[0])

        expect(previews.constructed).toHaveLength(1)
        expect(mapped.image).toBe(previews.constructed[0])
    })

    it('requests no preview while its points are of one class, whatever the map last counted of each class', async () => {
        const recipe = classificationRecipe([point(1)], {collect: {countPerClass: {1: 1, 2: 1}}})

        await open(recipe, classificationPresets(recipe)[0])

        expect(previews.constructed).toEqual([])
        expect(mapped.image).toBeNull()
    })
})

const ID = 'recipe-1'
const LISTING = [{id: ID, name: 'Recipe', type: 'BAND_MATH', revision: 1}]
const LABELS = 'featureLayerSources.Labels.type'
const RED = {id: 'red-id', name: 'red'}
const NIR = {id: 'nir-id', name: 'nir'}
const STYLE = {type: 'continuous', bands: ['red'], min: [0], max: [1], palette: ['#000000', '#FFFFFF']}
const INPUT = {imageId: 'img-1', name: 'i1', type: 'ASSET', id: 'users/x/image', includedBands: [RED, NIR], visualizations: [STYLE]}
const OUTPUT = {...INPUT, outputBands: [{...RED, defaultOutputName: 'red'}]}

const bandMathRecipe = outputImages => ({
    id: ID,
    type: 'BAND_MATH',
    revision: 1,
    ui: {initialized: true},
    model: {inputImagery: {images: [INPUT]}, calculations: {calculations: []}, outputBands: {outputImages}}
})

const point = value => ({x: value, y: value, class: value})

const classificationRecipe = (referenceData, ui = {}) => ({
    id: ID,
    type: 'CLASSIFICATION',
    revision: 1,
    ui: {initialized: true, ...ui},
    model: {
        inputImagery: {images: [{imageId: 'img-1', type: 'ASSET', id: 'users/x/image', bandSetSpecs: [{id: 'b', type: 'IMAGE_BANDS', class: 'IMAGE_BANDS', included: ['red', 'nir']}]}]},
        legend: {entries: [{id: 'forest', value: 1, label: 'Forest', color: '#006400'}, {id: 'water', value: 2, label: 'Water', color: '#0000ff'}]},
        trainingData: {dataSets: [{dataSetId: 'collected', name: 'Collected', type: 'COLLECTED', referenceData}]},
        auxiliaryImagery: [],
        classifier: {type: 'RANDOM_FOREST', numberOfTrees: 25}
    }
})

// The recipe's own image in its center area, as a recipe opens with no saved layers, showing `style`.
async function open(recipe, style = STYLE, content = <CenterArea/>) {
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: {[ID]: recipe},
            recipes: LISTING,
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: [],
            tabs: [{id: ID}]
        },
        assets: {user: [], other: []},
        dimensions: {width: 1024, height: 768}
    }
    io.storage = recipeStorage()
    const opening = storedOpenRecipes(initialState, io.storage)
    store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    opening.openIn(store)
    initializeLayers({recipeId: ID})
    actionBuilder('SELECT_VISUALIZATION')
        .set(['process.loadedRecipes', ID, 'layers.areas.center.imageLayer.layerConfig'], {visParams: style})
        .dispatch()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <MapLayerSourceContext.Provider value={resolveSource}>
            <Provider store={store}>
                <ActivationContext id='root'>
                    <SourceRuntimeProvider>
                        <Recipe id={ID}>
                            <TabContext id={ID} busyIn$={new Subject()}>
                                <EventShield>
                                    <PortalContainer/>
                                    <PortalContainer id='panels'/>
                                    <PortalContext id='panels'>
                                        <SplitContext.Provider value={{container, mode: 'grid', maximize: null}}>
                                            {content}
                                        </SplitContext.Provider>
                                    </PortalContext>
                                </EventShield>
                            </TabContext>
                        </Recipe>
                    </SourceRuntimeProvider>
                </ActivationContext>
            </Provider>
        </MapLayerSourceContext.Provider>
    ))
    await settled()
}

// The center area as the map renders it (map.jsx renderImageLayer), over a map that only takes layers.
const CenterArea = () => {
    const resolveSource = useContext(MapLayerSourceContext)
    const recipe = useSelector(state => state.process.loadedRecipes[ID])
    const {sourceId, layerConfig} = recipe.layers.areas.center.imageLayer
    const source = recipe.ui.imageLayerSources.find(({id}) => id === sourceId)
    return (
        <MapAreaContext mapArea={{
            area: 'center',
            updateLayerConfig: layerConfig => actionBuilder('UPDATE_LAYER_CONFIG')
                .set(['process.loadedRecipes', ID, 'layers.areas.center.imageLayer.layerConfig'], layerConfig)
                .dispatch(),
            includeAreaFeatureLayerSource: () => {},
            excludeAreaFeatureLayerSource: () => {}
        }}>
            {resolveSource({recipe, source, layerConfig, map: MAP}).layerComponent}
        </MapAreaContext>
    )
}

const ScopedDrawing = withLayers()(({describeSource, resolveSource, imageLayerSources, recipe, layers}) => {
    const {sourceId, layerConfig} = layers.areas.center.imageLayer
    const source = imageLayerSources.find(({id}) => id === sourceId)
    const {layerComponent} = resolveSource({recipe, source, layerConfig})
    return <section aria-label={describeSource(source)}>{layerComponent}</section>
})

const firstResolver = () => ({description: 'First source', layerComponent: <output>First drawing</output>})
const secondResolver = ({layerConfig}) => ({
    description: 'Second source',
    layerComponent: <output>{layerConfig?.visParams ? 'Second drawing' : 'Second drawing without style'}</output>
})

const ResolverPair = () => {
    const [firstMounted, setFirstMounted] = useState(true)
    return <>
        <button onClick={() => setFirstMounted(false)}>Unmount first map</button>
        {firstMounted && (
            <MapLayerSourceContext.Provider value={firstResolver}>
                <ScopedDrawing/>
            </MapLayerSourceContext.Provider>
        )}
        <MapLayerSourceContext.Provider value={secondResolver}>
            <ScopedDrawing/>
        </MapLayerSourceContext.Provider>
    </>
}

// The map the area draws on, holding the image layer it was last given (mapAreaLayout.jsx), among its overlays.
const mapped = {image: null}
const MAP = {
    setLayer: ({id, layer}) => id === 'imageLayer' && (mapped.image = layer),
    removeLayer: id => id === 'imageLayer' && (mapped.image = null)
}

// The output images as Output bands' Apply leaves them.
async function setOutputs(outputImages) {
    await act(async () => actionBuilder('SET_OUTPUTS')
        .set(['process.loadedRecipes', ID, 'model.outputBands.outputImages'], outputImages)
        .dispatch())
    await settled()
}

// The points collected on the map, as the collection sets them.
async function setPoints(referenceData) {
    await act(async () => actionBuilder('SET_POINTS')
        .set(['process.loadedRecipes', ID, 'model.trainingData.dataSets', {dataSetId: 'collected'}, 'referenceData'], referenceData)
        .dispatch())
    await settled()
}

const menuButton = () => document.querySelector('svg[data-icon="bars"]')?.closest('button') || null

async function openMenu() {
    await act(async () => menuButton().click())
    await settled()
}

const overlayToggle = label => [...document.querySelectorAll('button[aria-pressed]')].find(button => button.textContent === label)

async function toggleOverlay(label) {
    await act(async () => overlayToggle(label).click())
    await settled()
}

const overlayEnabled = label => overlayToggle(label).getAttribute('aria-pressed') === 'true'

const paletteDrawn = () => document.querySelector('[class*=palette]') !== null

const savedFeatureLayers = () =>
    selectFrom(store.getState(), ['process.loadedRecipes', ID, 'layers.areas.center.featureLayers'])

const selectedVisualization = () =>
    selectFrom(store.getState(), ['process.loadedRecipes', ID, 'layers.areas.center.imageLayer.layerConfig.visParams'])

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
