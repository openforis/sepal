import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {disposeInstalledSessions, installStore, storedOpenRecipes} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~/app/home/body/process/recipeSession/recipeStorage.test.fixtures'

// A Regression training on GEDI footprints calibrated with a forest inventory's biomass plots, through Regression's real
// Training data list and data set editor, over the real store, source runtime and recipe types. The editor calibrates
// the draft in Earth Engine - at once for a calibration already configured - and once enough plots pair, values the
// footprints within the Regression's first input image. Apply waits for footprints valued for the draft as edited,
// and stores them as the data set's points: an edited draft must be calibrated and valued again, and a calibration
// answered after the draft changed is not the draft's. Earth Engine is faked: a request answers when a test answers it.

const fake = vi.hoisted(() => ({calibrations: [], footprints: []}))
const io = vi.hoisted(() => ({storage: null}))
vi.mock('~/apiRegistry', async () => {
    const {asapScheduler, NEVER, observeOn, of, Subject} = await import('rxjs')
    return {default: {
        recipe: {save$: request => io.storage.save$(request), load$: () => NEVER, loadAll$: () => of(LISTING)},
        gee: {
            loadEETableColumns$: () => of(['agbd', 'year', 'plot_id']).pipe(observeOn(asapScheduler)),
            // A draft's calibration, answered when a test answers it.
            gediCalibration$: dataSet => {
                const result$ = new Subject()
                fake.calibrations.push({dataSet, result$})
                return result$
            },
            // A draft's footprints within an image, answered when a test answers them.
            gediFootprints$: (dataSet, image) => {
                const result$ = new Subject()
                fake.footprints.push({dataSet, image, result$})
                return result$
            },
            assetMetadata$: ({asset}) => of({type: 'Table', id: asset, properties: {}}),
            assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'TABLE', version: 'v1'}))}),
            datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}})
        }
    }}
})
vi.mock('~/translate', () => ({msg: (key, values) => {
    const name = Array.isArray(key) ? key.join('.') : key
    return values ? `${name} ${JSON.stringify(values)}` : name
}}))
vi.mock('~/user', () => ({isServiceAccount: () => false}))
vi.mock('~/eventPublisher', () => ({publishEvent: () => {}}))
vi.mock('~/widget/notifications', () => ({Notifications: {error: () => {}}}))
vi.mock('~/app/home/user/userDetails', () => ({userDetailsHint: () => {}}))
vi.mock('~/widget/tooltip', () => ({Tooltip: ({children}) => children}))
// The data set list is open; a data set's editor opens for the data set chosen in it, until it closes.
const editor = vi.hoisted(() => ({open: () => {}}))
vi.mock('~/widget/activation/activatable', async () => {
    const {useEffect, useState} = await import('react')
    return {
        withActivatable: ({id}) => Component => props => {
            const [dataSetId, setDataSetId] = useState(null)
            useEffect(() => {
                if (id === 'trainingDataSet') {
                    editor.open = setDataSetId
                }
            }, [])
            if (id === 'trainingDataSet') {
                return dataSetId
                    ? <Component {...props} activatable={{active: true, dataSetId, activate: () => {}, deactivate: () => setDataSetId(null)}}/>
                    : null
            }
            return <Component {...props} activatable={{active: true, activate: () => {}, deactivate: () => {}}}/>
        }
    }
})
vi.mock('~/widget/activation/activator', () => ({
    withActivators: () => Component => props =>
        <Component {...props} activator={{activatables: {
            trainingDataSet: {activate: ({dataSetId}) => editor.open(dataSetId)},
            button: {active: false, canActivate: true, toggle: () => {}}
        }}}/>
}))

const {addRecipeType} = await import('~/app/home/body/process/recipeTypeRegistry')
const {default: regression} = await import('./regression')
const {Recipe} = await import('~/app/home/body/process/recipeContext')
const {SourceRuntimeProvider, withSourceRuntime} = await import('~/app/home/body/process/sourceRuntime/sourceRuntimeContext')
const {TrainingData} = await import('./panels/trainingData/trainingData')
const {retrieveAvailability} = await import('../requirements/operationAvailability')
const {sourceProblemsOfState} = await import('../requirements/selectedSourceStatus')
const {EventShield} = await import('~/widget/eventShield')
const {PortalContainer, PortalContext} = await import('~/widget/portal')

addRecipeType(regression())

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, store, runtime

beforeEach(() => {
    fake.calibrations = []
    fake.footprints = []
})

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

describe('a new GEDI calibration', () => {
    it('starts from Bullock et al.\'s settings', async () => {
        await open([])

        await click(button('button.add'))
        await click(button('process.regression.panel.trainingData.type.GEDI_CALIBRATED.labelwidget.experimental.label'))

        expect(predictorBands()).toEqual(['rh5', 'rh45', 'rh91'])
    })
})

describe('a GEDI calibration opened in its editor', () => {
    it('is calibrated as configured, and with its footprints stored, can be applied without valuing them again', async () => {
        await open([calibration()])

        await editDataSet(NAME)
        expect(fake.calibrations.map(({dataSet}) => dataSet)).toEqual([expect.objectContaining(withoutCount(settings()))])
        await answer(fake.calibrations, 0, FIT)

        expect(shown()).toContain(`${DIAGNOSTICS}.summary`)
        expect(fake.footprints).toEqual([])
        expect(applyEnabled()).toBe(true)
    })

    it('once edited, values the footprints of the calibrated draft within the first input image, then applies them', async () => {
        await open([calibration()])
        await editDataSet(NAME)
        await answer(fake.calibrations, 0, FIT)

        await clickIn(RESPONSE, `${FORM}.transform.LOG`)
        expect(shown()).toContain(`${DIAGNOSTICS}.stale`)
        expect(applyEnabled()).toBe(false)
        await click(button(CALIBRATE))
        await answer(fake.calibrations, 1, FIT)
        expect(fake.footprints.map(({dataSet, image}) => [dataSet.model.response, image.id])).toEqual([['LOG', COMPOSITE]])
        expect(applyEnabled()).toBe(false)
        await answer(fake.footprints, 0, OTHER_FOOTPRINTS)
        await click(button('button.apply'))

        expect(savedDataSets()).toEqual([
            calibration({model: {...settings().model, response: 'LOG'}, referenceData: OTHER_FOOTPRINTS})
        ])
    })

    it('values no footprints on too few pairs, holding Apply and saying so', async () => {
        await open([calibration({referenceData: []})])

        await editDataSet(NAME)
        await answer(fake.calibrations, 0, {pairs: 3})

        expect(shown()).toContain(`${DIAGNOSTICS}.tooFewPairs {"pairs":3}`)
        expect(fake.footprints).toEqual([])
        expect(applyEnabled()).toBe(false)
    })

    it('holds Apply when calibrating fails, saying why', async () => {
        await open([calibration({referenceData: []})])

        await editDataSet(NAME)
        await fail(fake.calibrations, 0, `${FORM}.failure`)

        expect(shown()).toContain(`${FORM}.failure`)
        expect(applyEnabled()).toBe(false)
    })

    it('holds Apply when valuing footprints fails, saying why', async () => {
        await open([calibration({referenceData: []})])

        await editDataSet(NAME)
        await answer(fake.calibrations, 0, FIT)
        await fail(fake.footprints, 0, `${FORM}.footprintsFailure`)

        expect(shown()).toContain(`${FORM}.footprintsFailure`)
        expect(applyEnabled()).toBe(false)
    })

    it('takes none of a calibration answered after its draft changed', async () => {
        await open([calibration()])
        await editDataSet(NAME)

        await clickIn(RESPONSE, `${FORM}.transform.LOG`)
        await answer(fake.calibrations, 0, FIT)

        expect(shown()).toContain(`${DIAGNOSTICS}.stale`)
        expect(fake.footprints).toEqual([])
        expect(applyEnabled()).toBe(false)
    })

    it('changes nothing once cancelled', async () => {
        await open([calibration()])
        await editDataSet(NAME)
        await answer(fake.calibrations, 0, FIT)

        await clickIn(RESPONSE, `${FORM}.transform.LOG`)
        await click(button('button.cancel'))

        expect(savedDataSets()).toEqual([calibration()])
    })
})

describe('a Regression with a GEDI calibration', () => {
    it('storing its footprints, can run, without anything said in Training data', async () => {
        await open([calibration()])

        expect(sectionProblems()).toEqual({})
        expect(retrieveAvailable()).toBe(true)
    })

    it('storing no footprints, cannot run, missing training data', async () => {
        await open([calibration({referenceData: []})])

        expect(sectionProblems()).toEqual({trainingData: 'process.regression.panel.trainingData.missing'})
        expect(retrieveAvailable()).toBe(false)
    })
})

const REGRESSION = 'regression-1'
const COMPOSITE = 'composite-1'
const NAME = 'nfi_plots'
const FORM = 'process.regression.panel.trainingData.form.gediCalibration'
const DIAGNOSTICS = `${FORM}.diagnostics`
const RESPONSE = `${FORM}.response.label`
const CALIBRATE = `${FORM}.calibrate.label`

const LISTING = [
    {id: REGRESSION, name: 'Biomass', type: 'REGRESSION', revision: 1},
    {id: COMPOSITE, name: 'Landsat composite', type: 'MOSAIC', revision: 1}
]

// A fit of Bullock et al.'s model to 80 pairs.
const FIT = {
    pairs: 80,
    coefficients: [-64.3, -0.82, 6.45, 8.4],
    standardErrors: [12.7, 0.15, 2.5, 1.45],
    tValues: [-5.07, -5.38, 2.59, 5.79],
    correctionFactor: 1.01,
    r2: 0.52,
    rmse: 33.6,
    cvRmse: 24.4,
    correlations: []
}

const FOOTPRINTS = [{x: -60.1, y: -22.3, value: 41.2}, {x: -60.2, y: -22.4, value: 87.5}]
const OTHER_FOOTPRINTS = [{x: -58.7, y: -24.9, value: 12.3}]

// A calibration as applied: its settings and the footprints valued with them.
const calibration = (overrides = {}) => ({
    ...settings(),
    referenceData: FOOTPRINTS,
    ...overrides
})

const settings = () => ({
    dataSetId: 'gedi',
    name: NAME,
    type: 'GEDI_CALIBRATED',
    plots: {eeTable: 'users/x/nfi_plots', valueColumn: 'agbd', dateColumn: 'year'},
    gedi: {fromDate: '2019-03-25', toDate: null, minSensitivity: 0.95, leafOnOnly: true},
    matching: {maxDistance: 200, maxElevationDifference: 2, undisturbed: true, forestMask: null},
    model: {response: 'SQRT', predictors: [{band: 'rh5', transform: 'NONE'}, {band: 'rh45', transform: 'SQRT'}, {band: 'rh91', transform: 'SQRT'}]},
    footprintCount: 5000
})

const withoutCount = ({footprintCount: _footprintCount, ...dataSet}) => dataSet

const recipes = dataSets => [
    {
        id: REGRESSION, type: 'REGRESSION', revision: 1, ui: {initialized: true},
        model: {
            inputImagery: {images: [{
                imageId: 'image-1', type: 'RECIPE_REF', id: COMPOSITE,
                bandSetSpecs: [{id: 'image-bands', type: 'IMAGE_BANDS', class: 'IMAGE_BANDS', included: ['red', 'nir', 'swir1']}]
            }]},
            trainingData: {dataSets},
            auxiliaryImagery: [],
            classifier: {type: 'RANDOM_FOREST', numberOfTrees: 25, minLeafPopulation: 1, bagFraction: 0.5, seed: 1}
        }
    },
    {
        id: COMPOSITE, type: 'MOSAIC', revision: 1, ui: {initialized: true},
        model: {sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, cloudPercentageThreshold: 100}, compositeOptions: {corrections: ['SR'], compose: 'MEDIAN'}}
    }
]

const Runtime = withSourceRuntime()(({sourceRuntime}) => {
    runtime = sourceRuntime
    return null
})

async function open(dataSets) {
    const all = recipes(dataSets)
    const initialState = {
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes: Object.fromEntries(all.map(recipe => [recipe.id, recipe])),
            recipes: LISTING,
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            projects: [],
            tabs: [{id: REGRESSION}]
        },
        assets: {user: [{id: 'users/x/nfi_plots', type: 'Table', updateTime: 'T1'}], other: []},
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
            <SourceRuntimeProvider>
                <Runtime/>
                <Recipe id={REGRESSION}>
                    <EventShield>
                        <PortalContainer/>
                        <PortalContainer id='panels'/>
                        <PortalContext id='panels'>
                            <TrainingData/>
                        </PortalContext>
                    </EventShield>
                </Recipe>
            </SourceRuntimeProvider>
        </Provider>
    ))
    await settled()
}

// The data set chosen by its name in the list, opened in its editor.
const editDataSet = name => click([...document.querySelectorAll('*')].reverse()
    .find(element => element.textContent === name))

// The nth of the requests made answers with what Earth Engine found.
const answer = async (requests, index, result) => {
    await act(async () => {
        requests[index].result$.next(result)
        requests[index].result$.complete()
    })
    await settled()
}

// The nth of the requests made fails, saying why.
const fail = async (requests, index, messageKey) => {
    await act(async () => requests[index].result$.error({response: {messageKey}}))
    await settled()
}

const savedDataSets = () => store.getState().process.loadedRecipes[REGRESSION].model.trainingData.dataSets

const retrieveAvailable = () => retrieveAvailability({
    state: store.getState(),
    recipe: store.getState().process.loadedRecipes[REGRESSION],
    evidenceOwnerOf: id => runtime.evidenceOwnerOf(id),
    heldFor: key => runtime.heldFor(key),
    now: Date.now()
}).available

const sectionProblems = () =>
    sourceProblemsOfState(store.getState(), REGRESSION, id => runtime.evidenceOwnerOf(id), Date.now(), key => runtime.heldFor(key))

const shown = () => document.body.textContent

// A combo shows its selected option as its placeholder.
const predictorBands = () => [...document.querySelectorAll('input')]
    .map(input => input.placeholder)
    .filter(value => /^rh\d+$/.test(value))

const applyEnabled = () => button('button.apply')?.disabled === false

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

// The button so labelled within the field so labelled.
const clickIn = (fieldLabel, label) => click([...document.querySelectorAll(`[data-label="${fieldLabel}"] button`)]
    .find(button => button.textContent === label))

async function click(element) {
    expect(element).toBeDefined()
    await act(async () => element.click())
    await settled()
}

async function settled() {
    for (let i = 0; i < 5; i++) {
        await act(async () => {})
    }
}
