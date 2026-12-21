import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import * as classChange from '~/app/home/body/process/recipe/classChange/panels/inputImage/inputImage'
import * as indexChange from '~/app/home/body/process/recipe/indexChange/panels/inputImage/inputImage'
import * as masking from '~/app/home/body/process/recipe/masking/panels/inputImage/inputImage'
import {Recipe} from '~/app/home/body/process/recipeContext'
import * as recipeFormPanelModule from '~/app/home/body/process/recipeFormPanel'
import lookStyles from '~/style/look.module.css'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {withForm} from '~/widget/form/form'
import {stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Masking's and Index Change's and Class Change's image inputs: a new input - its model section absent - starts as an
// asset, a saved one keeps its type, either opening unedited with that one kind chosen beside its picker; choosing the
// other type in the input's label row replaces the input and clears what was selected or read for the previous one. The
// pickers, the kind buttons and Class Change's legend editor are the real ones; only the recipe form panel shell, whose
// context a recipe's panel provides, is passed through.

stubMessages(key => key)
stubPanelApi(() => ({
    gee: {
        assetMetadata$: () => NEVER,
        bands$: () => NEVER,
        datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}})
    },
    recipe: {load$: () => NEVER, loadAll$: () => of([])}
}))
stubPanelFunctions(recipeFormPanelModule, {RecipeFormPanel: ({children}) => <>{children}</>})

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const RECIPE_ID = 'recipe-under-edit'

let root, container

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe.each([
    ['Masking', masking, {bands: undefined}],
    ['Index Change', indexChange, {bands: undefined, band: undefined}],
    ['Class Change', classChange, {bands: {}, band: undefined, legendEntries: undefined}]
])('%s\'s image input', (_panel, panel, cleared) => {
    it('opens a new input on an asset, that kind alone chosen, unedited', async () => {
        await open(panel)

        expect(picker()).toBe('asset')
        expect(chosenKinds()).toEqual(['process.sourceType.ASSET'])
        expect(form().isDirty()).toBe(false)
    })

    it('opens a saved recipe input on its recipe, that kind alone chosen, unedited', async () => {
        await open(panel, {values: panel.modelToValues({type: 'RECIPE_REF', id: 'recipe-1'})})

        expect(picker()).toBe('recipe')
        expect(chosenKinds()).toEqual(['process.sourceType.RECIPE'])
        expect(form().isDirty()).toBe(false)
    })

    it('offers the other type in the input\'s label row, and choosing it starts the input over', async () => {
        const inputs = await open(panel, {edits: {section: 'ASSET', asset: 'users/me/image', bands: ['red'], band: 'red', metadata: {}, visualizations: [], legendEntries: []}})
        expect(picker()).toBe('asset')

        await act(async () => typeButton('process.sourceType.RECIPE').click())

        expect(picker()).toBe('recipe')
        expect(inputs().section.value).toBe('RECIPE_REF')
        expect(values(inputs(), ['asset', 'recipe', 'metadata', 'visualizations', ...Object.keys(cleared)]))
            .toEqual({asset: undefined, recipe: undefined, metadata: undefined, visualizations: undefined, ...cleared})
    })
})

// The panel over the values it opens with, edited as given.
const open = async (panel, {values = {}, edits = {}} = {}) => {
    let inputs
    const Host = withForm({fields: panel.fields})(props => {
        inputs = props.inputs
        openForm = props.form
        return <panel.InputImage {...props} title='Image' recipeActionBuilder={() => ({})}/>
    })
    const store = createStore((state = {
        dimensions: {width: 1024, height: 768},
        assets: {user: [], other: []},
        process: {loadedRecipes: {[RECIPE_ID]: {id: RECIPE_ID, type: 'MASKING', model: {}, ui: {}}}, recipes: [], tabs: [{id: RECIPE_ID}]}
    }, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(<Provider store={store}><EventShield><ActivationContext id='root'><Recipe id={RECIPE_ID}><Host values={values}/></Recipe></ActivationContext></EventShield></Provider>))
    await act(async () => Object.entries(edits).forEach(([name, value]) => inputs[name]?.set(value)))
    return () => inputs
}

let openForm

const form = () => openForm

// The kinds chosen beside the picker.
const chosenKinds = () => [...container.querySelectorAll('button')]
    .filter(button => button.classList.contains(lookStyles.highlight))
    .map(button => button.textContent)

const picker = () => container.querySelector('input[placeholder$="asset.placeholder"]')
    ? 'asset'
    : container.querySelector('input[placeholder^="widget.recipeInput."]') ? 'recipe' : undefined

const typeButton = label => [...container.querySelectorAll('button')]
    .find(button => button.textContent === label)

const values = (inputs, names) => Object.fromEntries(names.map(name => [name, inputs[name].value]))
