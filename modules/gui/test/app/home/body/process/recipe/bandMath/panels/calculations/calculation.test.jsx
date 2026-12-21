import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {selectFrom} from '~/stateUtils'
import * as formatter from '~/translate'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'

// A calculation edited in its panel, its Apply committing what Band Math derives from it (derivations.js) - the output
// bands following it - over a real store.

// Storage saves as the recipe module does (recipeStorage.test.fixtures.js); nothing here reads it.
const io = {storage: null}
stubPanelApi(async () => {
    const {NEVER} = await import('rxjs')
    return {recipe: {save$: request => io.storage.save$(request), load$: () => NEVER}}
})
stubPanelFunctions(formatter, {msg: (key, values) => values ? `${key} ${JSON.stringify(values)}` : key})

const {Calculation} = await import('~/app/home/body/process/recipe/bandMath/panels/calculations/calculation')
const {default: bandMath} = await import('~/app/home/body/process/recipe/bandMath/bandMath')
const {EventShield} = await import('~/widget/eventShield')
const {PortalContainer, PortalContext} = await import('~/widget/portal')

registerPanelRecipeTypes(() => [bandMath()])

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ID = 'band-math-1'

let root, container, store

let stopObserving
afterEach(disposeInstalledSessions)
afterEach(() => stopObserving?.())

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

describe('a FUNCTION calculation edited in its panel', () => {
    it('keeps the identity of its band, and so the name its output was given', async () => {
        await editCalculation(MAXIMUM)

        await type(CALCULATION_NAME, 'highest')
        await apply()

        expect(calculation().includedBands.map(({id}) => id)).toEqual([MAXIMUM_BAND.id])
        expect(outputBand()).toMatchObject({id: MAXIMUM_BAND.id, outputName: 'peak'})
    })

    it('renames the output it is taken from when its band is renamed, keeping the name it is output under', async () => {
        await editCalculation(MAXIMUM)

        await type(BAND_NAME, 'brightest')
        await apply()

        expect(outputBand()).toMatchObject({id: MAXIMUM_BAND.id, name: 'brightest', defaultOutputName: 'brightest', outputName: 'peak'})
    })
})

describe('a calculation another reads, edited in its panel', () => {
    it('changes nothing applied while edited, and is applied with the bands the other derives from it, in one write', async () => {
        await editCalculation(MAXIMUM, undefined, [DOUBLED])
        const saved = model()
        const writes = modelWrites()

        await type(BAND_NAME, 'brightest')

        expect(model()).toBe(saved)

        await apply()

        expect(writes).toEqual([model()])
        expect(model().calculations.calculations[1].includedBands.map(({id, name}) => `${id}:${name}`)).toEqual(['max-id:brightest'])
    })

    it('leaves everything applied as it was when cancelled', async () => {
        await editCalculation(MAXIMUM, undefined, [DOUBLED])
        const saved = model()

        await type(BAND_NAME, 'brightest')
        await cancel()

        expect(model()).toBe(saved)
    })
})

describe('an EXPRESSION calculation saved with bands named alike', () => {
    it('is opened as saved, and named apart once applied, keeping identities, expression and custom output names', async () => {
        await editCalculation(SAVED_ALIKE, SAVED_ALIKE_OUTPUTS)
        const saved = model()

        expect(saved).toEqual(sessionState(SAVED_ALIKE, SAVED_ALIKE_OUTPUTS).process.loadedRecipes[ID].model)

        await type(CALCULATION_NAME, 'c3')
        await apply()

        expect(calculation().includedBands.map(({id, name}) => [id, name])).toEqual([
            [RED.id, 'y'], [NIR.id, 'y_1'], [SWIR.id, 'y_2']
        ])
        expect(calculation().expression).toBe(SAVED_ALIKE.expression)
        expect(outputBands().map(({id, outputName}) => [id, outputName])).toEqual([
            [RED.id, undefined], [NIR.id, undefined], [SWIR.id, 'water']
        ])
    })
})

describe('an EXPRESSION calculation renaming its bands alike', () => {
    it('names each band apart, keeping its identity', async () => {
        await editCalculation(RENAMED_ALIKE)

        await type(BAND_RENAME, 'y')
        await apply()

        expect(calculation().includedBands.map(({id, name}) => [id, name])).toEqual([
            [RED.id, 'y'], [NIR.id, 'y_1'], [SWIR.id, 'y_2']
        ])
    })
})

describe('the bands a FUNCTION calculation uses', () => {
    const ADD_ALL = 'process.classification.panel.inputImagery.bandSetSpec.addBands.all.label'

    it('are offered per input as those it does not use yet, with a choice to add them all, and none once it uses all', async () => {
        await editCalculation(usingBands([RED, BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        await openBandPicker(0)

        expect(offered()).toEqual([ADD_ALL, NIR.name, SWIR.name])
        expect(addButtons().map(({disabled}) => disabled)).toEqual([false, true])
    })

    it('are added one at a time in the order of their input, leaving the other inputs\' alone', async () => {
        await editCalculation(usingBands([RED, BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        await openBandPicker(0)
        await choose(SWIR.name)
        await apply()

        expect(usedBandNames()).toEqual(['red', 'swir', 'blue'])
    })

    it('are added all at once, those already used kept', async () => {
        await editCalculation(usingBands([NIR, BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        await openBandPicker(0)
        await choose(ADD_ALL)
        await apply()

        expect(usedBandNames()).toEqual(['red', 'nir', 'swir', 'blue'])
    })

    it('are added as a band named all, which is not the choice to add them all', async () => {
        const all = {id: 'all-id', name: 'all'}
        await editCalculation(usingBands([RED]), undefined, undefined, [{...INPUT, includedBands: [RED, NIR, all]}])

        await openBandPicker(0)
        await choose('all')
        await apply()

        expect(usedBandNames()).toEqual(['red', 'all'])
    })

    it('are shown as none, under the title of their input, when it has none used, with nothing to remove', async () => {
        await editCalculation(usingBands([BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        const titles = [...document.querySelectorAll('*')].filter(element => !element.children.length).map(({textContent}) => textContent)
        const trash = document.querySelector('svg[data-icon="trash"]').closest('button')

        expect(titles).toContain(INPUT.name)
        expect(document.body.textContent).toContain('process.panels.inputImagery.form.noBands')
        expect(trash.disabled).toBe(true)
    })

    it('are removed one at a time, by their button', async () => {
        await editCalculation(usingBands([RED, NIR, BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        await act(async () => bandButton('red').click())
        await apply()

        expect(usedBandNames()).toEqual(['nir', 'blue'])
    })

    it('are removed all at once for one input, leaving the other inputs\' alone', async () => {
        await editCalculation(usingBands([RED, NIR, BLUE]), undefined, undefined, [INPUT, SECOND_INPUT])

        await press(document.querySelector('svg[data-icon="trash"]').closest('button'))
        await act(async () => bandButton('button.removeAll').click())
        await apply()

        expect(usedBandNames()).toEqual(['blue'])
    })
})

const CALCULATION_NAME = 'process.bandMath.panel.calculations.form.calculationName.label'
const BAND_RENAME = 'process.bandMath.panel.calculations.form.bandRename.REGEX.label'
const BAND_NAME = 'process.bandMath.panel.calculations.form.bandName.label'

const RED = {id: 'red-id', name: 'red'}
const NIR = {id: 'nir-id', name: 'nir'}
const SWIR = {id: 'swir-id', name: 'swir'}
const INPUT = {imageId: 'input-1', name: 'i1', type: 'ASSET', id: 'users/x/image', includedBands: [RED, NIR, SWIR]}

const BLUE = {id: 'blue-id', name: 'blue'}
const SECOND_INPUT = {imageId: 'input-2', name: 'i2', type: 'ASSET', id: 'users/x/second', includedBands: [BLUE]}

const usingBands = bands => ({
    ...MAXIMUM,
    usedBands: bands.map(band => ({...band, imageId: band === BLUE ? SECOND_INPUT.imageId : INPUT.imageId, imageName: band === BLUE ? SECOND_INPUT.name : INPUT.name}))
})

const MAXIMUM_BAND = {id: 'max-id', imageId: 'calc-1', imageName: 'c1', name: 'max', type: 'continuous', legendEntries: []}
const MAXIMUM = {
    imageId: 'calc-1', name: 'c1', type: 'FUNCTION', reducer: 'max', dataType: 'auto',
    usedBands: [RED, NIR].map(band => ({...band, imageId: INPUT.imageId, imageName: INPUT.name})),
    includedBands: [MAXIMUM_BAND]
}

// An expression doubling MAXIMUM, read whole.
const DOUBLED = {
    imageId: 'calc-3', name: 'c3', type: 'EXPRESSION', expression: 'c1 * 2', dataType: 'auto', bandRenameStrategy: 'SUFFIX',
    bandRename: '', usedBands: [MAXIMUM_BAND], includedBands: [MAXIMUM_BAND]
}

// An expression yielding every band of its input, each renamed by a pattern matching the whole name.
const RENAMED_ALIKE = {
    imageId: 'calc-2', name: 'c2', type: 'EXPRESSION', expression: 'i1', dataType: 'auto',
    bandRenameStrategy: 'REGEX', regex: '(.*)', bandRename: 'x',
    usedBands: [],
    includedBands: [RED, NIR, SWIR].map(({id}) => ({id, name: 'x', imageId: 'calc-2', imageName: 'c2'}))
}

// The same, saved with two of its bands named alike, the third output under a name of the user's.
const SAVED_ALIKE = {
    ...RENAMED_ALIKE,
    bandRename: 'y',
    includedBands: [[RED, 'y'], [NIR, 'y_1'], [SWIR, 'y_1']].map(([{id}, name]) => ({id, name, imageId: 'calc-2', imageName: 'c2'}))
}
const SAVED_ALIKE_OUTPUTS = SAVED_ALIKE.includedBands.map(band => ({
    ...band, defaultOutputName: band.name, ...(band.id === SWIR.id && {outputName: 'water'})
}))

const sessionState = (calculation, outputBands = [{...MAXIMUM_BAND, defaultOutputName: 'max', outputName: 'peak'}], later = [], images = [INPUT]) => ({
    process: {
        loadedRecipes: {
            [ID]: {
                id: ID, type: 'BAND_MATH', revision: 1,
                model: {
                    inputImagery: {images},
                    calculations: {calculations: [calculation, ...later]},
                    outputBands: {outputImages: [{...calculation, outputBands}]}
                },
                ui: {initialized: true}
            }
        },
        recipes: [{id: ID, name: 'Band math', type: 'BAND_MATH', revision: 1}],
        saveStates: {},
        tabs: [{id: ID}]
    },
    dimensions: {width: 1024, height: 768}
})

// The panel opened on `calculation`, saved before the `later` calculations.
const editCalculation = async (calculation, outputBands, later, images) => {
    const initialState = sessionState(calculation, outputBands, later, images)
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
                        <Calculation/>
                    </PortalContext>
                </EventShield>
            </PanelRecipe>
        </Provider>
    ))
    await openPanel(ID, 'calculation', {imageId: calculation.imageId})
    await settled()
}

const type = async (label, text) => {
    const input = document.querySelector(`[data-label="${label}"] input`)
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
        input.dispatchEvent(new Event('input', {bubbles: true}))
    })
}

const apply = async () => {
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'button.apply').click())
    await settled()
}

const cancel = async () => {
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === 'button.cancel').click())
    await settled()
}

// Each model the store holds from now on, as it is written.
const modelWrites = () => {
    const writes = []
    let last = model()
    stopObserving = store.subscribe(() => model() !== last && writes.push(last = model()))
    return writes
}

const model = () => selectFrom(store.getState(), ['process.loadedRecipes', ID, 'model'])

const calculation = () => model().calculations.calculations[0]

const outputBands = () => model().outputBands.outputImages[0].outputBands

const outputBand = () => outputBands()[0]

const addButtons = () => [...document.querySelectorAll('svg[data-icon="plus"]')].map(icon => icon.closest('button'))

// The picker of the nth input's bands, opened by its "+".
const openBandPicker = async index => {
    await act(async () => addButtons()[index].click())
    await settled()
}

const offered = () => [...document.querySelectorAll('[data-hook="option"]')].map(element => element.textContent)

const choose = async label => {
    await act(async () => [...document.querySelectorAll('[data-hook="option"]')].find(element => element.textContent === label).click())
    await settled()
}

const bandButton = name => [...document.querySelectorAll('button')].find(button => button.textContent === name)

// A button pressed as a user presses it.
const press = async button => {
    await act(async () => {
        button.dispatchEvent(new MouseEvent('mouseenter', {bubbles: true}))
        button.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}))
        button.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}))
    })
    await settled()
}

const usedBandNames = () => calculation().usedBands.map(({name}) => name)

const settled = () => act(async () => {})
