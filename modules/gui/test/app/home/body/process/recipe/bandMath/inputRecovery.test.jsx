import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {asapScheduler, observeOn, of, Subject} from 'rxjs'
import {afterEach, expect, it} from 'vitest'

import {readImageOutput} from '#sepal/recipe/output/readImageOutput'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import bandMath from '~/app/home/body/process/recipe/bandMath/bandMath'
import {BandMathToolbar} from '~/app/home/body/process/recipe/bandMath/panels/bandMathToolbar'
import {RecipeImageLayer} from '~/app/home/body/process/recipe/map/recipeImageLayer'
import {buildMapDependencyGraph} from '~/app/home/body/process/recipe/outputs/mapDependencyGraph'
import remapping from '~/app/home/body/process/recipe/remapping/remapping'
import {getPreSetVisualizations} from '~/app/home/body/process/recipe/remapping/visualizations'
import {retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {sourceProblemsOfState} from '~/app/home/body/process/recipe/requirements/selectedSourceStatus'
import {requestGate} from '~/app/home/body/process/recipe/requirements/sourceRequirements'
import stack from '~/app/home/body/process/recipe/stack/stack'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as previewModule from '~/app/home/map/layer/earthEngineImageLayer'
import lookStyles from '~/style/look.module.css'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {TabContext} from '~/widget/tabs/tabContext'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Real input add/remove/apply, and what their commits derive, over saved-model-shaped references. Source observations
// are synthetic; readiness, section feedback and the downstream gates are the real shared reads.
const io = {storage: null}
stubPanelApi(() => ({
    gee: {
        bands$: ({asset, recipe, includeDataTypes}) => of((asset || recipe?.id === SOURCE ? ['red', 'nir'] : ['expr', 'mean'])
            .map(name => includeDataTypes ? {name, arrayDimensions: 0} : name)),
        assetMetadata$: () => of({type: 'Image', bandNames: ['red', 'nir'],
            bands: ['red', 'nir'].map(id => ({id, data_type: {type: 'PixelType', precision: 'float'}})), properties: {}}
        ).pipe(observeOn(asapScheduler)),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}})
    },
    recipe: {save$: request => io.storage.save$(request), load$: id => io.storage.load$(id), loadAll$: () => of([])}
}))
stubMessages((key, values) => values ? `${key} ${JSON.stringify(values)}` : key)
const preview = {shown: null}
stubPanelFunctions(previewModule, {EarthEngineImageLayer: class {
    constructor({previewRequest, watchedProps}) {
        this.previewRequest = previewRequest
        this.watchedProps = watchedProps
    }
    removeFromMap() {}
}})

registerPanelRecipeTypes(() => [bandMath(), remapping(), stack()])
const RemappingRenderer = ({layer}) => {
    preview.shown = layer
    return null
}
const recipeRendererFor = type => type === 'REMAPPING' ? RemappingRenderer : undefined

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const ID = 'math'
const SOURCE = 'users/x/source'
const OTHER = 'users/x/other'
const IMG = 'process.panels.inputImagery.button'
let root, container, store
afterEach(async () => {
    await close()
    disposeInstalledSessions()
})

it('restores both reference kinds and calculated outputs, each state the store holds already consistent', async () => {
    const saved = fixture()
    await open(saved)
    expectAvailable(true)
    expect(preview.shown).toBeTruthy()
    const states = []
    const unsubscribe = store.subscribe(() => states.push(model()))
    try {
        await removeInput()
        const removed = model()
        expectAvailable(false)
        expect(preview.shown).toBeNull()
        expect(calculations().map(c => c.imageId)).toEqual(['expression', 'reducer'])
        await draftInput('ASSET', SOURCE, ['red'])
        expect(model()).toBe(removed)
        expectAvailable(false)
        await press('button.apply')
        const usedBands = state => state.calculations.calculations.flatMap(calculation => calculation.usedBands)
        const holds = (state, imageId) => state.inputImagery.images.some(image => image.imageId === imageId)
        const reconnected = states.find(state => state.inputImagery.images.some(image => image.id === SOURCE))
        const input = reconnected.inputImagery.images.find(image => image.id === SOURCE)
        // An observer of the store never sees the input gone while its references have lost the source they reconnect by,
        // nor the new input before its references and band ids agree with it.
        expect(states.filter(state => !holds(state, 'old-input')).every(state => usedBands(state).every(band => band.imageSource))).toBe(true)
        expect(usedBands(reconnected).map(band => band.imageId)).toEqual([input.imageId, input.imageId])
        expect(input.includedBands.map(({id}) => id)).toEqual(['red-id'])
    } finally {
        unsubscribe()
    }
    const restored = images().find(image => image.id === SOURCE)
    expect(restored.imageId).not.toBe('old-input')
    expect(restored.name).toBe('i1')
    expect(calculations()[0].expression).toBe(saved.model.calculations.calculations[0].expression)
    expect(calculations()[1]).toMatchObject({reducer: 'mean', dataType: 'float', bandName: 'mean',
        usedBands: [{imageId: restored.imageId, imageName: 'i1', name: 'red'}]})
    expect(model().outputBands).toEqual(saved.model.outputBands)
    expectAvailable(true)
    expect(preview.shown).toBeTruthy()
    // Another applied edit forces normal derivation, which must not replace calculated output identities/names.
    await click(innermost(SOURCE))
    await addBand('nir')
    await press('button.apply')
    expect(model().outputBands).toEqual(saved.model.outputBands)
    expectAvailable(true)
})

it('keeps missing reducer chips on opening and Cancel, and clears them after automatic source recovery', async () => {
    await open(fixture())
    await removeInput()
    const removed = calculations()
    await press('process.bandMath.panel.calculations.button')
    await click(innermost('mean'))
    let chip = button('red')
    expect(chip.className).toContain(lookStyles.cancel)
    expect(button('button.apply').disabled).toBe(true)
    expect(calculations()).toEqual(removed)
    await press('button.cancel')
    expect(calculations()).toEqual(removed)
    expectAvailable(false)
    await press(IMG)
    await draftInput('ASSET', SOURCE, ['red'])
    await press('button.apply')
    expectAvailable(true)
    await press('process.bandMath.panel.calculations.button')
    await click(innermost('mean'))
    chip = button('red')
    expect(chip.className).not.toContain(lookStyles.cancel)
    expect(button('button.apply').disabled).toBe(false)
    expect(calculations()[1].usedBands[0].name).toBe('red')
})

it('Cancel preserves the saved error and references', async () => {
    await open(fixture())
    await removeInput()
    const saved = model()
    await draftInput('ASSET', SOURCE, ['red'])
    await press('button.cancel')
    expect(model()).toEqual(saved)
    expectAvailable(false)
})

const band = (id, name) => ({id, name, type: 'continuous', legendEntries: []})
const input = (imageId, name, type, id, includedBands) => ({imageId, name, type, id, includedBands,
    bands: Object.fromEntries(includedBands.map(({name}) => [name, {}])), visualizations: []})
const fixture = (type = 'ASSET') => {
    const red = {...band('red-id', 'red'), imageId: 'old-input', imageName: 'i1'}
    const mean = {...band('mean-id', 'mean'), imageId: 'reducer', imageName: 'c2'}
    return {id: ID, type: 'BAND_MATH', revision: 1, ui: {initialized: true}, model: {
        inputImagery: {images: [input('old-input', 'i1', type, SOURCE, [band('red-id', 'red')]),
            input('remaining', 'i2', 'ASSET', 'users/x/remaining', [band('nir-id', 'nir')])]},
        calculations: {calculations: [
            {imageId: 'expression', name: 'c1', type: 'EXPRESSION', expression: 'i1.red * 2', dataType: 'float',
                usedBands: [red], includedBands: [red]},
            {imageId: 'reducer', name: 'c2', type: 'FUNCTION', reducer: 'mean', dataType: 'float', bandName: 'mean',
                usedBands: [red], includedBands: [mean]}
        ]},
        outputBands: {outputImages: [
            {imageId: 'expression', name: 'c1', outputBands: [{...red, outputName: 'expr', defaultOutputName: 'red'}]},
            {imageId: 'reducer', name: 'c2', outputBands: [{...mean, outputName: 'mean', defaultOutputName: 'mean'}]}
        ]}
    }}
}
const sourceRecipe = () => ({id: SOURCE, type: 'STACK', revision: 1, ui: {initialized: true}, model: {
    inputImagery: {images: [{imageId: 'source', type: 'ASSET', id: 'users/x/base', includedBands: [{band: 'red'}, {band: 'nir'}]}]},
    bandNames: {bandNames: [{imageId: 'source', bands: ['red', 'nir'].map(name => ({originalName: name, outputName: name}))}]}
}})
const downstream = {id: 'over', type: 'REMAPPING', revision: 1, ui: {initialized: true}, model: {
    inputImagery: {images: [{imageId: 'math', type: 'RECIPE_REF', id: ID, includedBands: [{band: 'expr'}]}]},
    legend: {entries: [{id: 'one', value: 1, label: 'One', color: '#123456', constraints: []}]}
}}
const recipe = () => store.getState().process.loadedRecipes[ID]
const model = () => recipe().model
const images = () => model().inputImagery.images
const calculations = () => model().calculations.calculations
const shared = (target = recipe()) => readImageOutput({
    graph: buildMapDependencyGraph({recipe: target, loadedRecipes: store.getState().process.loadedRecipes}),
    declarationFor: ({type}) => recipeType(type)?.imageOutput,
    readinessFor: ({type}) => recipeType(type),
    observationFor: ({type}) => ({bands: (type === 'ASSET' ? ['red', 'nir'] : ['expr', 'mean'])
        .map(name => ({name, dataType: {arrayDimensions: 0}})), evidence: []})
})
function expectAvailable(available) {
    for (const target of [recipe(), downstream]) {
        const output = shared(target)
        const context = {state: store.getState(), recipe: target, heldFor: () => output}
        expect(output.readiness.status).toBe(available ? 'READY' : 'NOT_READY')
        expect(retrieveAvailability(context).available).toBe(available)
        expect(Boolean(requestGate({...context, operation: 'IMAGE_OUTPUT'}))).toBe(!available)
        const marks = sourceProblemsOfState(context.state, target.id, undefined, Date.now(), context.heldFor)
        // The diagnosis stays with Band Math; the dependent only marks its input on it.
        expect(marks).toEqual(available ? {} : target.id === ID
            ? {calculations: expect.anything()}
            : {inputImagery: expect.stringContaining('process.source.status.recipeNeedsAttention')})
    }
}
async function open(saved) {
    preview.shown = null
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {loadedRecipes: {[ID]: saved, [SOURCE]: sourceRecipe(), over: downstream},
            recipes: [{id: ID, type: 'BAND_MATH', name: 'Math', revision: 1},
                {id: SOURCE, type: 'STACK', name: 'Source recipe', revision: 1},
                {id: 'over', type: 'REMAPPING', name: 'Over', revision: 1}],
            recipeListing: {checkedAt: Date.now()}, saveStates: {}, folders: [], tabs: [{id: ID}, {id: SOURCE}]},
        assets: {user: [SOURCE, OTHER, 'users/x/remaining'].map(id => ({id, type: 'Image', updateTime: 'T1'})), other: []},
        dimensions: {width: 1024, height: 768}
    }
    io.storage = recipeStorage()
    const opening = storedOpenRecipes(initialState, io.storage)
    store = createStore((state = opening.state, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    opening.openIn(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(<Provider store={store}><ActivationContext id='root'><SourceRuntimeProvider>
        <Recipe id={ID}>
            <TabContext id={ID} busyIn$={new Subject()}>
                <RecipeImageLayer
                    recipeRendererFor={recipeRendererFor}
                    source={{id: 'over-layer', sourceConfig: {recipeId: 'over'}}}
                    layerConfig={{visParams: getPreSetVisualizations(downstream)[0]}} map={{}}/>
            </TabContext>
            <EventShield><PortalContainer/><PortalContainer id='panels'/><PortalContext id='panels'>
                <BandMathToolbar/>
            </PortalContext></EventShield></Recipe>
    </SourceRuntimeProvider></ActivationContext></Provider>))
    await settled()
    await press(IMG)
}
async function close() {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
}
async function removeInput(type = 'ASSET', source = SOURCE) {
    let row = innermost(type === 'ASSET' ? source : 'Source recipe')
    while (!row.querySelector('svg[data-icon="trash"]')) row = row.parentElement
    await pressFully(row.querySelector('svg[data-icon="trash"]').closest('button'))
    await pressFully(button('button.remove'))
}
async function draftInput(type, source, bands) {
    await press('button.add')
    if (type === 'RECIPE_REF') {
        await press('process.sourceType.RECIPE')
        await click(field('widget.recipeInput.label').querySelector('input'))
        await click(option('Source recipe'))
    } else await selectAsset(source)
    for (const band of bands) await addBand(band)
}
async function selectAsset(source) {
    const picker = field('process.classChange.panel.inputImage.asset.label').querySelector('input')
    await click(picker)
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(picker, source)
        picker.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await click(option(source))
}
async function addBand(name) {
    if (!document.querySelector('input[placeholder="process.classification.panel.inputImagery.bandSetSpec.addBands.placeholder"]')) {
        await click(document.querySelector('svg[data-icon="plus"]').closest('button'))
    }
    await click(option(name))
}
const button = label => [...document.querySelectorAll('button')].find(element => element.textContent.includes(label))
const field = label => document.querySelector(`[data-label="${label}"]`)
const option = label => [...document.querySelectorAll('[data-hook="option"]')].find(element => element.textContent === label)
const innermost = text => [...document.querySelectorAll('*')]
    .filter(element => element.textContent === text && ![...element.children].some(child => child.textContent === text)).pop()
const press = label => click(button(label))
async function click(element) {
    expect(element).toBeTruthy()
    await act(async () => element.click())
    await settled()
}
async function pressFully(element) {
    await act(async () => ['mouseenter', 'mousedown', 'mouseup', 'click']
        .forEach(type => element.dispatchEvent(new MouseEvent(type, {bubbles: true}))))
    await settled()
}
async function settled() {
    for (let i = 0; i < 5; i++) await act(async () => {})
}
