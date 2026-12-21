import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {Observable, of} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {IMAGE_OUTPUT, PIXEL_OBSERVATIONS, PIXEL_SEGMENTS} from '#sepal/recipe/output/readiness'
import {breakDetectionPresets} from '~/app/home/body/process/recipe/ccdc/breakDetection'
import ccdc from '~/app/home/body/process/recipe/ccdc/ccdc'
import * as aoiLayer from '~/app/home/body/process/recipe/map/aoi'
import * as layerSources from '~/app/home/body/process/recipe/map/recipeImageLayerSource'
import {mapProductGate, pixelOperationsAvailability, retrieveAvailability} from '~/app/home/body/process/recipe/requirements/operationAvailability'
import {requestGate} from '~/app/home/body/process/recipe/requirements/sourceRequirements'
import {Recipe} from '~/app/home/body/process/recipeContext'
import {SourceRuntimeProvider, withSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as mapView from '~/app/home/map/map'
import {selectFrom} from '~/stateUtils'
import {ActivationContext} from '~/widget/activation/activationContext'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import toolbarButtonStyles from '~/widget/toolbar/toolbarButton.module.css'
import * as tooltip from '~/widget/tooltip'
import {openPanel} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, openStoredRecipe} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~test/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'
import {tooltipText} from '~test/widget/tooltip.test.fixtures'

// TMask screens a pixel's observations with two of the bands CCDC segments, so an enabled one must use breakpoint bands
// (type/ccdc.js). A Sources Apply may remove one it uses: OPT is then marked, and what segments the image is held,
// until either section repairs it. The CCDC root, its toolbar and panels, the store and the source runtime are real;
// storage answers as the recipe module does, Earth Engine with CCDC's segment bands, and no request ever completes for a
// chart.

const fake = {storage: null}
stubPanelApi(() => ({
    gee: {
        bands$: () => of(['tStart', 'tEnd', 'tBreak', 'numObs', 'changeProb', 'ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude']),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        loadCCDCSegments$: () => new Observable(),
        loadTimeSeriesObservations$: () => new Observable()
    },
    recipe: {load$: id => fake.storage.load$(id), loadAll$: () => of(LISTING), save$: request => fake.storage.save$(request)}
}))
stubMessages((key, values) => {
    const text = [key].flat().join('.')
    return values ? `${text} ${JSON.stringify(values)}` : text
})
stubPanelFunctions(Notifications, {error: () => {}})
// A tooltip's text is rendered where it is attached, to be read without hovering.
stubPanelFunctions(tooltip, {
    Tooltip: ({msg, disabled, children}) => !disabled && [msg].flat().map(tooltipText).some(line => typeof line === 'string')
        ? <span data-tooltip={JSON.stringify([msg].flat().map(tooltipText).filter(line => typeof line === 'string'))}>{children}</span>
        : children
})
// The panels the test opens are open; no toolbar button is pressed.
// The root's map and its layers: the toolbar is what is looked at.
stubPanelFunctions(mapView, {Map: ({children}) => children})
stubPanelFunctions(aoiLayer, {Aoi: () => null})
stubPanelFunctions(layerSources, {initializeLayers: () => {}})

registerPanelRecipeTypes(() => [ccdc()])
const Root = ccdc().components.recipe

let root, container, store, runtime

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    disposeInstalledSessions()
})

describe('a TMask band removed from the breakpoint bands in Sources', () => {
    it('retains the TMask selection in OPT when a radar source replaces the optical breakpoint bands', async () => {
        await open({breakpointBands: ['green', 'swir1'], tmaskBands: ['green', 'swir1'], panels: ['sources']})

        await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
        await press('button.apply')

        expect(model().sources.breakpointBands).toEqual(['VV'])
        expect(model().ccdcOptions.tmaskBands).toEqual(['green', 'swir1'])
        for (const gate of [retrieveGate(), operationGate(IMAGE_OUTPUT), operationGate(PIXEL_SEGMENTS)]) {
            expect(gate).toMatchObject({withdraw: true, section: OPT})
        }
        expect(operationGate(PIXEL_OBSERVATIONS)).toBe(null)
        expect(countGate()).toBe(null)

        await press(OPT)
        expect(chosenOf(TMASK_BANDS)).toEqual(['green', 'swir1'])
        expect(errorsOf(TMASK_BANDS)).toEqual([missing(['green', 'swir1'])])
    })

    it('is removed, marking OPT and holding what segments the image, while the count and the observations stay available', async () => {
        await open({breakpointBands: ['green', 'swir1', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['sources']})
        expect(inError(OPT)).toBe(false)

        await toggle(BREAKPOINT_BANDS, 'swir1')
        await press('button.apply')

        expect(model().sources.breakpointBands).toEqual(['green', 'ndvi'])
        expect(inError(OPT)).toBe(true)
        expect(buttonTooltip(OPT)).toContain(missing(['swir1']))
        for (const gate of [retrieveGate(), operationGate(IMAGE_OUTPUT), operationGate(PIXEL_SEGMENTS)]) {
            expect(gate).toMatchObject({withdraw: true, section: OPT})
        }
        expect(operationGate(PIXEL_OBSERVATIONS)).toBe(null)
        expect(countGate()).toBe(null)
    })

    it('stays chosen in OPT, which opens unchanged and says what is missing and how to repair it', async () => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['ccdcOptions']})

        expect(choicesOf(TMASK_BANDS)).toEqual(['green', 'ndvi', 'swir1'])
        expect(chosenOf(TMASK_BANDS)).toEqual(['green', 'swir1'])
        expect(errorsOf(TMASK_BANDS)).toEqual([missing(['swir1'])])
        expect(button('button.close').disabled).toBe(false)
    })

    it('refuses OPT\'s Apply and Enter for a draft keeping it, whatever else the draft changes', async () => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['ccdcOptions']})
        const applied = model()

        await toggle(DATE_FORMAT, 'process.ccdc.panel.dates.form.dateFormat.jDays.label')

        expect(errorsOf(TMASK_BANDS)).toEqual([missing(['swir1'])])
        expect(button('button.apply').disabled).toBe(true)
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
        await act(async () => document.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})))
        await settled()

        expect(model()).toBe(applied)
        expect(chosenOf(TMASK_BANDS)).toEqual(['green', 'swir1'])
    })

    it('stays chosen, the model unchanged, as OPT renders again over a session read completing', async () => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['ccdcOptions']})
        const applied = model()

        await act(async () => store.dispatch({type: 'LISTING_CHECKED', reduce: state => ({
            ...state, process: {...state.process, recipeListing: {checkedAt: Date.now() + 1}}
        })}))
        await settled()

        expect(chosenOf(TMASK_BANDS)).toEqual(['green', 'swir1'])
        expect(model()).toBe(applied)
    })

    it('can be removed from TMask in OPT, which then offers the breakpoint bands alone', async () => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['ccdcOptions']})

        await toggle(TMASK_BANDS, 'swir1')

        expect(choicesOf(TMASK_BANDS)).toEqual(['green', 'ndvi'])
        expect(chosenOf(TMASK_BANDS)).toEqual(['green'])
    })
})

describe('a TMask using a band that is not a breakpoint band', () => {
    it.each([
        ['choosing two breakpoint bands in OPT', async () => {
            await toggle(TMASK_BANDS, 'swir1')
            await toggle(TMASK_BANDS, 'ndvi')
            await press('button.apply')
            return ['green', 'ndvi']
        }],
        ['clearing TMask in OPT', async () => {
            await toggle(TMASK_BANDS, 'green')
            await toggle(TMASK_BANDS, 'swir1')
            await press('button.apply')
            return []
        }],
        ['choosing a preset in OPT', async () => {
            await press('button.less')
            await toggle(BREAK_DETECTION, 'process.ccdc.panel.options.form.breakDetection.moderate.label')
            await press('button.apply')
            return undefined
        }]
    ])('is repaired by %s, clearing OPT\'s mark and what was held', async (_case, repair) => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['ccdcOptions']})
        expect(inError(OPT)).toBe(true)

        const tmaskBands = await repair()

        expect(model().ccdcOptions.tmaskBands).toEqual(tmaskBands)
        expect(inError(OPT)).toBe(false)
        expect(retrieveGate()).toBe(null)
        expect(operationGate(PIXEL_SEGMENTS)).toBe(null)
    })

    it('is repaired by restoring the band as a breakpoint band in Sources', async () => {
        await open({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1'], panels: ['sources']})
        expect(inError(OPT)).toBe(true)

        await toggle(BREAKPOINT_BANDS, 'swir1')
        await press('button.apply')

        expect(model().sources.breakpointBands).toEqual(['green', 'ndvi', 'swir1'])
        expect(model().ccdcOptions.tmaskBands).toEqual(['green', 'swir1'])
        expect(inError(OPT)).toBe(false)
        expect(retrieveGate()).toBe(null)
    })
})

describe('a CCDC whose TMask uses no band that is not a breakpoint band', () => {
    it.each([
        ['a preset', undefined],
        ['advanced settings without TMask', [], {lambda: 25}],
        ['two breakpoint bands', ['green', 'ndvi']]
    ])('with %s marks nothing and holds nothing, OPT offering its breakpoint bands', async (_case, tmaskBands, options) => {
        await open({breakpointBands: ['green', 'swir1', 'ndvi'], tmaskBands, options, panels: ['ccdcOptions']})

        expect(inError(OPT)).toBe(false)
        expect(retrieveGate()).toBe(null)
        expect(operationGate(PIXEL_SEGMENTS)).toBe(null)
        if (tmaskBands) {
            expect(choicesOf(TMASK_BANDS)).toEqual(['green', 'swir1', 'ndvi'])
            expect(chosenOf(TMASK_BANDS)).toEqual(tmaskBands)
            expect(errorsOf(TMASK_BANDS)).toEqual([])
        }
    })
})

describe('OPT\'s TMask bands', () => {
    it('can be chosen while there is a breakpoint band to choose, however few', async () => {
        await open({breakpointBands: ['ndvi'], tmaskBands: [], options: {lambda: 25}, panels: ['ccdcOptions']})

        expect(choicesOf(TMASK_BANDS)).toEqual(['ndvi'])
        expect(choiceButtons(TMASK_BANDS).every(({disabled}) => !disabled)).toBe(true)
    })
})

it('saves the chosen detection preset for the applied ALOS-2 source', async () => {
    await open({
        breakpointBands: ['HH'], sources: {dataSetType: 'RADAR', dataSets: {ALOS_2: ['ALOS_2']}},
        panels: ['ccdcOptions']
    })

    await toggle(BREAK_DETECTION, 'process.ccdc.panel.options.form.breakDetection.aggressive.label')
    await press('button.apply')

    expect(model().ccdcOptions).toMatchObject({minObservations: 3, chiSquareProbability: 0.75, lambda: 30})
})

const CCDC = 'ccdc-1'
const OPT = 'process.ccdc.panel.options.button'
const BREAKPOINT_BANDS = 'process.ccdc.panel.sources.form.breakpointBands.label'
const TMASK_BANDS = 'process.ccdc.panel.options.form.tmaskBands.label'
const BREAK_DETECTION = 'process.ccdc.panel.options.form.breakDetection.label'
const DATE_FORMAT = 'process.ccdc.panel.dates.form.dateFormat.label'
const LISTING = [{id: CCDC, name: 'CCDC', type: 'CCDC', revision: 1}]

const missing = bands => `process.ccdc.panel.options.form.tmaskBands.notBreakpointBands ${JSON.stringify({bands: bands.join(', '), count: bands.length})}`

const ccdcRecipe = ({breakpointBands, tmaskBands, options, sources = {}}) => ({
    id: CCDC,
    type: 'CCDC',
    title: 'CCDC',
    revision: 1,
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSetType: 'OPTICAL', classification: null, dataSets: {LANDSAT: ['LANDSAT_8']}, assets: [], cloudPercentageThreshold: 75, breakpointBands, ...sources},
        options: {corrections: ['SR']},
        opticalPreprocess: {corrections: ['SR']},
        ccdcOptions: {...breakDetectionPresets(sources.dataSets).moderate, ...options, ...(tmaskBands && {tmaskBands})}
    },
    ui: {initialized: true}
})

const model = () => selectFrom(store.getState(), ['process.loadedRecipes', CCDC, 'model'])

const applied = () => selectFrom(store.getState(), ['process.loadedRecipes', CCDC])

const retrieveGate = () => retrieveAvailability({
    state: store.getState(), recipe: applied(), evidenceOwnerOf: id => runtime.evidenceOwnerOf(id), heldFor: key => runtime.heldFor(key), now: Date.now()
}).gate

const operationGate = operation => operation === IMAGE_OUTPUT
    ? requestGate({state: store.getState(), recipe: applied(), operation, evidenceOwnerOf: id => runtime.evidenceOwnerOf(id), heldFor: key => runtime.heldFor(key), now: Date.now()})
    : pixelOperationsAvailability({state: store.getState(), recipe: applied(), heldFor: key => runtime.heldFor(key), operations: [operation]}).gate

const countGate = () => mapProductGate({state: store.getState(), recipe: applied(), product: {name: 'COUNT'}, heldFor: key => runtime.heldFor(key)})

const field = label => document.querySelector(`[data-label="${label}"]`)

// The choices a field offers, by name: its buttons but the one marking its errors, which names nothing.
const choiceButtons = label => [...field(label).querySelectorAll('button')].filter(({textContent}) => textContent)

const choicesOf = label => choiceButtons(label).map(({textContent}) => textContent)

const chosenOf = label => choiceButtons(label)
    .filter(({className}) => /_highlight_/.test(className))
    .map(({textContent}) => textContent)

// What a field's label says of it as errors: the tooltip of the icon marking them.
const errorsOf = label => {
    const tooltip = field(label)?.querySelector('[data-feedback="error"]')?.closest('[data-tooltip]')
    return tooltip ? JSON.parse(tooltip.dataset.tooltip) : []
}

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

const inError = label => button(label).classList.contains(classOf(toolbarButtonStyles, 'error'))

// What a section's toolbar button says of it.
const buttonTooltip = label => [...document.querySelectorAll('[data-tooltip]')]
    .filter(element => element.contains(button(label)) || button(label).contains(element))
    .flatMap(element => JSON.parse(element.dataset.tooltip))
    .join(' | ')

const classOf = (styles, name) => {
    if (!styles[name]) {
        throw new Error(`No ${name} class to look for`)
    }
    return styles[name].split(' ')[0]
}

const press = async label => {
    await act(async () => button(label).click())
    await settled()
}

const toggle = async (label, band) => {
    await act(async () => [...field(label).querySelectorAll('button')].find(({textContent}) => textContent === band).click())
    await settled()
}

const RuntimeProbe = withSourceRuntime()(({sourceRuntime}) => {
    runtime = sourceRuntime
    return null
})

async function open({breakpointBands, tmaskBands, options, sources, panels}) {
    const recipe = ccdcRecipe({breakpointBands, tmaskBands, options, sources})
    fake.storage = recipeStorage({records: [recipe]})
    const initialState = {
        dimensions: {width: 1024, height: 768},
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: {},
            recipes: LISTING,
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: []
        }
    }
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    openStoredRecipe(store, fake.storage, CCDC)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <RuntimeProbe/>
                <PortalContainer/>
                <PortalContainer id='test-portal'/>
                <PortalContext id='test-portal'>
                    <EventShield>
                        <ActivationContext id='root'>
                            <Recipe id={CCDC}>
                                <Root/>
                            </Recipe>
                        </ActivationContext>
                    </EventShield>
                </PortalContext>
            </SourceRuntimeProvider>
        </Provider>
    ))
    if (recipe.ui.initialized) {
        for (const panel of panels) await openPanel(recipe.id, panel)
    }
    await settled()
}

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
