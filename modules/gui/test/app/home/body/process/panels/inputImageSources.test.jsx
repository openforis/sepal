import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {selectFrom} from '~/stateUtils'
import lookStyles from '~/style/look.module.css'
import * as formatter from '~/translate'
import * as tooltipView from '~/widget/tooltip'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'

// The source of an input chosen in the panel editing it, as each input imagery form offers it, over a real store: a
// source another input of the recipe uses is not offered, or is refused where it is typed. A saved recipe whose inputs
// already share a source stays editable. Every form offers the kind of source beside its picker, starting a new input as
// an asset.

const fake = {metadata: null}
const io = {storage: null}
stubPanelApi(async () => {
    const {from, NEVER, of} = await import('rxjs')
    return {
        recipe: {save$: request => io.storage.save$(request), load$: () => NEVER, loadAll$: () => NEVER},
        gee: {
            // Answered later, as Earth Engine answers.
            assetMetadata$: () => from(Promise.resolve(fake.metadata)),
            datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}}),
            bands$: () => NEVER
        }
    }
})
// Every recipe listed is of a type producing an image, so only what the form itself excludes is not offered.
registerPanelRecipeTypes(() => ['STACK', 'CLASSIFICATION', 'MOSAIC', 'BAND_MATH', 'REMAPPING'].map(id => ({
    id,
    sourceRequirements: [],
    getPreSetVisualizations: () => []
})))
stubPanelFunctions(formatter, {msg: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key})

// A tooltip's text is rendered where it is attached, to be read without hovering.
stubPanelFunctions(tooltipView, {
    Tooltip: ({msg, disabled, children}) => msg && !disabled && typeof msg !== 'function'
        ? <span data-tooltip={JSON.stringify([msg].flat().filter(Boolean))}>{children}</span>
        : children
})

const {InputImage: SharedInputImage} = await import('~/app/home/body/process/panels/inputImagery/inputImage')
const {InputImage: DerivedInputImage} = await import('~/app/home/body/process/panels/inputImageryWithDerived/inputImage')
const {InputImage: BandMathInputImage} = await import('~/app/home/body/process/recipe/bandMath/panels/inputImagery/inputImage')
const {EventShield} = await import('~/widget/eventShield')
const {PortalContainer, PortalContext} = await import('~/widget/portal')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ID = 'recipe-1'
const ASSET_X = 'users/x/image-x'
const ASSET_Y = 'users/x/image-y'

let root, container, store

beforeEach(() => {
    fake.metadata = {
        type: 'Image',
        bandNames: ['red', 'nir'],
        bands: ['red', 'nir'].map(id => ({id, data_type: {type: 'PixelType', precision: 'float'}})),
        properties: {}
    }
})

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

const FORMS = [
    {
        form: 'Stack and Remapping', InputImage: SharedInputImage,
        recipeSection: 'process.sourceType.RECIPE',
        assetLabel: 'process.classChange.panel.inputImage.asset.label',
        bands: {red: {}, nir: {}}
    },
    {
        form: 'the classification family', InputImage: DerivedInputImage,
        recipeSection: 'process.sourceType.RECIPE',
        assetLabel: 'process.classification.panel.inputImagery.form.asset.label',
        bands: ['red', 'nir']
    },
    {
        form: 'Band Math', InputImage: BandMathInputImage,
        recipeSection: 'process.sourceType.RECIPE',
        assetLabel: 'process.classChange.panel.inputImage.asset.label',
        bands: {red: {}, nir: {}}
    }
]

describe.each(FORMS)('an input in the form of $form', ({InputImage, assetLabel, bands}) => {
    const input = (imageId, type, id) => inputOf(imageId, type, id, bands)

    it('starts new as an asset, its kind offered beside the picker', async () => {
        await editInput(InputImage, {images: [], imageId: 'input-new'})

        expect(field(assetLabel)).not.toBeNull()
        expect(panelButton('process.sourceType.ASSET').classList.contains(lookStyles.highlight)).toBe(true)
        expect(panelButton('process.sourceType.RECIPE').classList.contains(lookStyles.highlight)).toBe(false)
        expect(applyEnabled()).toBe(false)
    })

    it('keeps the kind of a saved input, opening unedited', async () => {
        await editInput(InputImage, {images: [input('input-a', 'RECIPE_REF', 'mosaic-1')], imageId: 'input-a'})

        expect(field('widget.recipeInput.label')).not.toBeNull()
        expect(field(assetLabel)).toBeNull()
        expect(panelButton('button.apply')).toBeUndefined()
    })
})

describe.each(FORMS)('an input in the form of $form', ({InputImage, recipeSection, assetLabel, bands}) => {
    const input = (imageId, type, id) => inputOf(imageId, type, id, bands)

    it('cannot be added with an asset another input uses, and can with another', async () => {
        await editInput(InputImage, {images: [input('input-a', 'ASSET', ASSET_X)], imageId: 'input-new'})

        await selectAsset(assetLabel, ASSET_X)
        expect(errorsOf(assetLabel)).toEqual([expect.stringContaining(DUPLICATE)])
        expect(applyEnabled()).toBe(false)

        await selectAsset(assetLabel, ASSET_Y)
        expect(errorsOf(assetLabel)).toEqual([])
    })

    it('is not offered a recipe another input uses', async () => {
        await editInput(InputImage, {images: [input('input-a', 'RECIPE_REF', 'mosaic-1')], imageId: 'input-new'})
        await choose(recipeSection)

        await openRecipeOptions()

        expect(offered()).toContain('Other mosaic')
        expect(offered()).not.toContain('Mosaic')
    })

    it('cannot be changed to the asset of another input', async () => {
        const images = [input('input-a', 'ASSET', ASSET_X), input('input-b', 'ASSET', ASSET_Y)]
        await editInput(InputImage, {images, imageId: 'input-b'})

        await selectAsset(assetLabel, ASSET_X)

        expect(errorsOf(assetLabel)).toEqual([expect.stringContaining(DUPLICATE)])
        expect(applyEnabled()).toBe(false)
    })

    it('keeps the asset it shares with another input in a saved recipe, applying an edit that leaves it', async () => {
        const images = [input('input-a', 'ASSET', ASSET_X), input('input-b', 'ASSET', ASSET_X)]
        await editInput(InputImage, {images, imageId: 'input-b'})

        await addBand('nir')
        await apply()

        expect(savedImages().map(({imageId, id}) => [imageId, id])).toEqual([['input-a', ASSET_X], ['input-b', ASSET_X]])
    })

    it('can be given back the asset it shares with another input in a saved recipe', async () => {
        const images = [input('input-a', 'ASSET', ASSET_X), input('input-b', 'ASSET', ASSET_X)]
        await editInput(InputImage, {images, imageId: 'input-b'})
        await selectAsset(assetLabel, ASSET_Y)

        await selectAsset(assetLabel, ASSET_X)

        expect(errorsOf(assetLabel)).toEqual([])
    })
})

const DUPLICATE = 'process.panels.inputImagery.form.duplicateSource'

const inputOf = (imageId, type, id, bands) => ({
    imageId, name: imageId, type, id,
    ...(type === 'ASSET' ? {asset: id} : {recipe: id}),
    bands,
    includedBands: [{id: `${imageId}-red`, name: 'red', band: 'red'}],
    bandSetSpecs: [{id: `${imageId}-spec`, type: 'IMAGE_BANDS', included: ['red']}]
})

const editInput = async (InputImage, {images, imageId}) => {
    const initialState = {
        process: {
            loadedRecipes: {
                [ID]: {id: ID, type: 'STACK', revision: 1, model: {inputImagery: {images}, calculations: {calculations: []}}, ui: {initialized: true}}
            },
            recipes: [
                {id: ID, name: 'Recipe', type: 'STACK', revision: 1},
                {id: 'mosaic-1', name: 'Mosaic', type: 'MOSAIC', revision: 1},
                {id: 'mosaic-2', name: 'Other mosaic', type: 'MOSAIC', revision: 1}
            ],
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: [],
            tabs: [{id: ID}]
        },
        assets: {user: [ASSET_X, ASSET_Y].map(id => ({id, type: 'Image', updateTime: 'T1'})), other: []},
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
    await act(async () => root.render(
        <Provider store={store}>
            <PanelRecipe id={ID}>
                <EventShield>
                    <PortalContainer/>
                    <PortalContainer id='panels'/>
                    <PortalContext id='panels'>
                        <InputImage/>
                    </PortalContext>
                </EventShield>
            </PanelRecipe>
        </Provider>
    ))
    await openPanel(ID, 'inputImage', {imageId})
    await settled()
}

// The kind of source chosen beside the picker.
const choose = label => act(async () => panelButton(label).click())

// An asset typed into the picker and chosen from what it offers, as a user chooses it.
const selectAsset = async (label, id) => {
    const input = field(label).querySelector('input')
    await act(async () => input.click())
    await act(async () => setValue(input, id))
    await act(async () => option(id).click())
    await settled()
}

// A band the input does not yet include added, as its "+" offers it.
const addBand = async name => {
    await act(async () => document.querySelector('svg[data-icon="plus"]').closest('button').click())
    await act(async () => option(name).click())
    await settled()
}

const savedImages = () => selectFrom(store.getState(), ['process.loadedRecipes', ID, 'model.inputImagery.images'])

const openRecipeOptions = () => act(async () => field('widget.recipeInput.label').querySelector('input').click())

const setValue = (input, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
}

const options = () => [...document.querySelectorAll('[data-hook="option"]')]

const option = label => options().find(element => element.textContent.includes(label))

const offered = () => options().map(element => element.textContent)

const field = label => document.querySelector(`[data-label="${label}"]`)

// What a field's label says of it as errors: the tooltip of the icon marking them.
const errorsOf = label => {
    const tooltip = field(label).querySelector('[data-feedback="error"]')?.closest('[data-tooltip]')
    return tooltip ? JSON.parse(tooltip.dataset.tooltip) : []
}

const panelButton = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

// An unedited panel offers no Apply.
const applyEnabled = () => panelButton('button.apply')?.disabled === false

const apply = async () => {
    await act(async () => panelButton('button.apply').click())
    await settled()
}

const settled = () => act(async () => {})
