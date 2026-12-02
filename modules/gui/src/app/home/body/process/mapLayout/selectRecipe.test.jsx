import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {Recipe, recipeActivationPath} from '~/app/home/body/process/recipeContext'
import {registerPanelRecipeTypes, stubPanelApi} from '~/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~/stubMessages.test.fixtures'
import {activateIn} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'

import {SelectRecipe} from './selectRecipe'

// Adding and editing a recipe layer source through its form, over the real panel, activation, form and recipe picker.
// Only the recipe service answers from here, with the recipes the owner's listing names.

stubPanelApi(() => ({recipe: {load$: id => of({id, type: 'MOSAIC', model: {}, title: `Recipe ${id}`})}}))
stubMessages(key => key)
registerPanelRecipeTypes(() => [{id: 'MOSAIC'}])

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const OWNER = 'owner'

let root, container, store

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

describe('editing a recipe layer source', () => {
    // Only the owner's project is offered until ALL is chosen; the layer may show a recipe from any.
    it('shows the recipe it references when that recipe is in another project', async () => {
        await show({id: 'elsewhere', name: 'In another project', type: 'MOSAIC', projectId: 'p2'})

        expect(input('recipe').placeholder).toBe('In another project')
    })
})

describe('a recipe layer source\'s name', () => {
    it('is saved with a source added under it, apart from what the source shows', async () => {
        await open()

        await choose('Recipe two')
        await type('Before the fire')
        await press('button.add')

        const [added] = layers().additionalImageLayerSources
        expect(added.sourceConfig).toEqual({recipeId: 'recipe-2'})
        expect(layers().imageLayerSourceNames).toEqual({[added.id]: 'Before the fire'})
    })

    it('is offered for editing, and cleared, the layer is called by its recipe again', async () => {
        await open({source: SOURCE, names: {[SOURCE.id]: 'Before the fire'}})
        expect(input('name').value).toBe('Before the fire')

        await type('')
        await press('button.apply')

        expect(layers().imageLayerSourceNames).toEqual({})
        expect(layers().additionalImageLayerSources).toEqual([SOURCE])
    })

    it('is kept when the source is made to show another recipe', async () => {
        await open({source: SOURCE, names: {[SOURCE.id]: 'Before the fire'}})

        await choose('Recipe three')
        await press('button.apply')

        expect(layers().additionalImageLayerSources[0].sourceConfig.recipeId).toBe('recipe-3')
        expect(layers().imageLayerSourceNames).toEqual({[SOURCE.id]: 'Before the fire'})
    })

    it('is not saved, nor the recipe chosen, when the edit is cancelled', async () => {
        await open({source: SOURCE, names: {[SOURCE.id]: 'Before the fire'}})
        const before = layers()

        await choose('Recipe three')
        await type('After the fire')
        await press('button.cancel')

        expect(layers()).toBe(before)
    })
})

const SOURCE = {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: 'recipe-2', description: 'Recipe recipe-2'}}

const LISTED = [
    {id: 'recipe-2', name: 'Recipe two', type: 'MOSAIC', projectId: 'p1'},
    {id: 'recipe-3', name: 'Recipe three', type: 'MOSAIC', projectId: 'p1'}
]

// The form opened to add a source, or to edit `source`, over a layout naming `names`.
const open = ({source, names} = {}) =>
    show(undefined, {
        source,
        layers: {
            additionalImageLayerSources: source ? [source] : [],
            ...(names ? {imageLayerSourceNames: names} : {})
        }
    })

const input = name => document.body.querySelector(`input[name="${name}"]`) ?? document.body.querySelector('input')

const choose = async label => {
    await act(async () => document.body.querySelector('input').click())
    const option = [...document.body.querySelectorAll('li')]
        .map(item => item.firstElementChild)
        .find(element => element?.textContent === label)
    expect(option).toBeDefined()
    await act(async () => option.click())
}

const type = value => act(async () => {
    const field = document.body.querySelector('input[name="name"]')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', {bubbles: true}))
})

const press = label => act(async () => [...document.body.querySelectorAll('button')]
    .find(button => button.textContent === label).click())

const layers = () => store.getState().process.loadedRecipes[OWNER].layers

const show = async (referenced, {source, layers: shown} = {}) => {
    const shownSource = referenced
        ? {id: 'source-1', type: 'Recipe', sourceConfig: {recipeId: referenced.id}}
        : source
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {
            loadedRecipes: {
                [OWNER]: {
                    id: OWNER, type: 'MOSAIC', projectId: 'p1', model: {}, ui: {},
                    layers: shown || {additionalImageLayerSources: [shownSource]}
                }
            },
            recipes: [
                {id: OWNER, name: 'The owner', type: 'MOSAIC', projectId: 'p1'},
                ...(referenced ? [referenced] : LISTED)
            ],
            projects: [{id: 'p1', name: 'Project one'}, {id: 'p2', name: 'Project two'}],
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
                    <SelectRecipe/>
                </Recipe>
            </EventShield>
        </Provider>
    ))
    await act(async () => {
        expect(activateIn(recipeActivationPath(['activation'], OWNER), 'selectRecipe', {source: shownSource})).toBe(true)
    })
}
