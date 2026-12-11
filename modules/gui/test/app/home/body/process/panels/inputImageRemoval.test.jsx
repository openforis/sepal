import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {selectFrom} from '~/stateUtils'
import * as formatter from '~/translate'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'

// An input removed from the input imagery a recipe lists, as each of its panels removes it, over a real store. A saved
// recipe can hold two inputs of one source - an asset or a recipe - each its own entry.

// Storage saves as the recipe module does (recipeStorage.test.fixtures.js); nothing here reads it.
const io = {storage: null}
stubPanelApi(async () => {
    const {NEVER} = await import('rxjs')
    return {recipe: {save$: request => io.storage.save$(request), load$: () => NEVER}}
})
stubPanelFunctions(formatter, {msg: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key})

const {InputImagery: SharedInputImagery} = await import('~/app/home/body/process/panels/inputImagery/inputImagery')
const {InputImagery: DerivedInputImagery} = await import('~/app/home/body/process/panels/inputImageryWithDerived/inputImagery')
const {InputImagery: BandMathInputImagery} = await import('~/app/home/body/process/recipe/bandMath/panels/inputImagery/inputImagery')
const {EventShield} = await import('~/widget/eventShield')
const {PortalContainer, PortalContext} = await import('~/widget/portal')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ID = 'recipe-1'

let root, container, store

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

const PANELS = [
    ['Stack and Remapping', SharedInputImagery],
    ['the classification family', DerivedInputImagery],
    ['Band Math', BandMathInputImagery]
]

const SOURCES = [
    ['an asset', {type: 'ASSET', id: 'users/x/image'}],
    ['a recipe', {type: 'RECIPE_REF', id: 'mosaic-1'}]
]

describe.each(PANELS)('an input removed in the input imagery of %s', (_panel, InputImagery) => {
    describe.each(SOURCES)('where two inputs share %s', (_source, source) => {
        it.each([
            ['first', 0],
            ['second', 1]
        ])('is the %s alone, leaving the other as configured', async (_case, removed) => {
            const inputs = [input('input-a', source, ['red']), input('input-b', source, ['nir'])]
            const remaining = inputs[1 - removed]
            await openInputImagery(InputImagery, inputs)

            await remove(rows()[removed])

            expect(model().inputImagery.images).toEqual([remaining])
            expect(ui().inputImagery.images.map(({imageId}) => imageId)).toEqual([remaining.imageId])
            expect(rows()).toHaveLength(1)
        })
    })
})

describe('an input of the classification family removed while another shares its source', () => {
    it('leaves the source on the map until the last input of it is removed', async () => {
        const source = {type: 'ASSET', id: 'users/x/image'}
        await openInputImagery(DerivedInputImagery, [input('input-a', source, ['red']), input('input-b', source, ['nir'])], {
            additionalImageLayerSources: [{id: source.id, type: 'Asset', sourceConfig: {asset: source.id}}],
            areas: {center: {id: 'area-1', imageLayer: {sourceId: source.id}}}
        })

        await remove(rows()[0])
        expect(layerSourceIds()).toEqual([source.id])
        expect(areaSourceIds()).toEqual([source.id])

        await remove(rows()[0])
        expect(layerSourceIds()).toEqual([])
        expect(areaSourceIds()).not.toContain(source.id)
    })
})

const input = (imageId, {type, id}, bands) => ({
    imageId, name: imageId, type, id,
    includedBands: bands.map(name => ({id: `${imageId}-${name}`, name}))
})

// What the panel editing an input holds for it: the values its model maps to.
const values = ({imageId, type, id}) => ({imageId, section: type, [type === 'ASSET' ? 'asset' : 'recipe']: id})

const openInputImagery = async (InputImagery, images, layers = {}) => {
    const initialState = {
        process: {
            loadedRecipes: {
                [ID]: {
                    id: ID, type: 'STACK', revision: 1,
                    model: {inputImagery: {images}},
                    ui: {initialized: true, inputImagery: {images: images.map(values)}},
                    layers
                }
            },
            recipes: [{id: ID, name: 'Recipe', type: 'STACK', revision: 1}, {id: 'mosaic-1', name: 'Mosaic', type: 'MOSAIC', revision: 1}],
            saveStates: {},
            tabs: [{id: ID}]
        },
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
                        <InputImagery/>
                    </PortalContext>
                </EventShield>
            </PanelRecipe>
        </Provider>
    ))
    await openPanel(ID, 'inputImagery')
    await settled()
}

// The inputs listed, in order, each by the button removing it.
const rows = () => [...document.querySelectorAll('svg[data-icon="trash"]')].map(icon => icon.closest('button'))

// A row's remove button pressed, and the removal confirmed where it asks to be, as a user does.
const remove = async removeButton => {
    await press(removeButton)
    const confirm = [...document.querySelectorAll('button')].find(button => button.textContent === 'button.remove')
    confirm && await press(confirm)
    await settled()
}

const press = button => act(async () => {
    button.dispatchEvent(new MouseEvent('mouseenter', {bubbles: true}))
    button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
    button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
    button.dispatchEvent(new MouseEvent('click', {bubbles: true}))
})

const recipe = () => selectFrom(store.getState(), ['process.loadedRecipes', ID])

const model = () => recipe().model

const ui = () => recipe().ui

const layerSourceIds = () => (recipe().layers.additionalImageLayerSources || []).map(({id}) => id)

const areaSourceIds = () => Object.values(recipe().layers.areas || {}).map(({imageLayer}) => imageLayer?.sourceId)

const settled = () => act(async () => {})
