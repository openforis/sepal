import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {openPanel, PanelRecipe} from '~/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore, openStoredRecipe} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {SourceRuntimeProvider, withSourceRuntime} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as mapView from '~/app/home/map/map'
import format from '~/format'
import {englishCatalog} from '~/scopedCatalog.test.fixtures'
import {selectFrom} from '~/stateUtils'
import {stubMessages} from '~/stubMessages.test.fixtures'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PortalContainer, PortalContext} from '~/widget/portal'
import toolbarButtonStyles from '~/widget/toolbar/toolbarButton.module.css'
import {tooltipText} from '~/widget/tooltip.test.fixtures'
import {stubTooltipTexts} from '~/widget/tooltipTexts.test.fixtures'

import * as aoiLayer from '../map/aoi'
import * as layerSources from '../map/recipeImageLayerSource'
import {layerProduct} from '../outputs/layerProduct'
import {mapProductGate, retrieveAvailability} from '../requirements/operationAvailability'
import {withSectionMarks} from '../requirements/sectionButton'
import {requestGate} from '../requirements/sourceRequirements'
import landTrendr from './landTrendr'
import {defaultModel} from './landTrendrRecipe'

// What LandTrendr's change map needs of its Sources (type/landTrendr.js): data sets, one of which may hold imagery in its
// years, and an index the collection they configure can carry. Sources keep what was chosen shown and say what is wrong
// beside it; the Sources button is marked, and the image and Retrieve held, until it is repaired. The root, its toolbar
// and Sources panel, the store and the source runtime are real; Earth Engine is never asked for anything.

const fake = {storage: null, english: false}
const english = englishCatalog()
stubPanelApi(() => ({
    gee: {
        bands$: () => of([]),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))})
    },
    recipe: {load$: id => fake.storage.load$(id), loadAll$: () => of(LISTING), save$: request => fake.storage.save$(request)}
}))
// A message is its key and values, a message given no values reading as one given none, as the real one does; in English,
// the real one says it from the catalogue.
stubMessages((key, values, defaultMessage) => {
    if (fake.english) {
        return english.msg(key, values, defaultMessage)
    }
    const text = [key].flat().join('.')
    return values && Object.keys(values).length ? `${text} ${JSON.stringify(values)}` : text
})
stubPanelFunctions(Notifications, {error: () => {}})
stubTooltipTexts()
// The root's map and its layers: the toolbar is what is looked at.
stubPanelFunctions(mapView, {Map: ({children}) => children})
stubPanelFunctions(aoiLayer, {Aoi: () => null})
stubPanelFunctions(layerSources, {initializeLayers: () => {}})
registerPanelRecipeTypes(() => [landTrendr()])
const Root = landTrendr().components.recipe

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, store, runtime
const sections = {mark: null}

beforeEach(() => {
    sections.mark = null
    fake.english = false
})

afterEach(disposeInstalledSessions)

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
})

describe('a LandTrendr\'s Sources opened untouched', () => {
    it('mark and hold nothing when valid, offering the indexes its data sets compute', async () => {
        await open({dataSets: {LANDSAT: LANDSAT}, index: 'nbr'})

        expect(chosenOf(DATA_SETS)).toEqual(LANDSAT.map(dataSetLabel))
        expect(choicesOf(INDEX)).toEqual(INDEXES.map(label))
        expect(chosenOf(INDEX)).toEqual(['NBR'])
        expect(button('button.close')).toBeDefined()
        expect(inError(SOURCES)).toBe(false)
        expect(imageGate()).toBe(null)
        expect(retrieveGate()).toBe(null)
    })

    it('keep an index the data sets cannot compute chosen and explained, holding the image, Retrieve and the annual mosaic', async () => {
        await open({dataSets: {SENTINEL_2: ['SENTINEL_2']}, index: 'ebbi'})
        const applied = model()

        expect(choicesOf(INDEX)).toEqual([...INDEXES.filter(index => index !== 'ebbi'), 'ebbi'].map(label))
        expect(chosenOf(INDEX)).toEqual(['EBBI'])
        expect(errorsOf(INDEX)).toEqual([thermalLacking()])
        expect(button('button.close')).toBeDefined()
        expect(inError(SOURCES)).toBe(true)
        expect(sectionTooltip('sources')).toContain(thermalLacking())
        for (const gate of [imageGate(), retrieveGate(), annualMosaicGate()]) {
            expect(gate).toMatchObject({withdraw: true, section: SOURCES})
        }
        expect(model()).toBe(applied)
    })

    it('keep data sets the dates exclude chosen, an unrelated edit applied keeping them', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_9', 'LANDSAT_TM']}, index: 'nbr'}, {startYear: 1985, endYear: 1995})
        const applied = model()

        expect(chosenOf(DATA_SETS)).toEqual(['LANDSAT_9', 'LANDSAT_TM'].map(dataSetLabel))
        expect(errorsOf(DATA_SETS)).toEqual([])
        expect(button('button.close')).toBeDefined()
        await rerender()
        expect(model()).toBe(applied)

        await toggle(INDEX, 'NDVI')
        await press('button.apply')

        expect(model().sources).toMatchObject({dataSets: {LANDSAT: ['LANDSAT_9', 'LANDSAT_TM']}, index: 'ndvi'})
    })

    it('leave an unset index unset, said at once, holding the image until one is chosen', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}})
        const applied = model()

        expect(chosenOf(INDEX)).toEqual([])
        expect(errorsOf(INDEX)).toEqual([INDEX_REQUIRED])
        expect(button('button.close')).toBeDefined()
        expect(inError(SOURCES)).toBe(true)
        expect(retrieveGate()).toMatchObject({withdraw: true, section: SOURCES})
        expect(model()).toBe(applied)

        await toggle(INDEX, 'NBR')
        await press('button.apply')

        expect(model().sources.index).toBe('nbr')
        expect(inError(SOURCES)).toBe(false)
        expect(retrieveGate()).toBe(null)
    })

    it.each([
        ['as an empty object', {dataSets: {}, index: 'nbr'}],
        ['as empty lists', {dataSets: {LANDSAT: [], SENTINEL_2: []}, index: 'nbr'}],
        ['as null', {dataSets: null, index: 'nbr'}],
        ['not at all', {index: 'nbr'}]
    ])('keep the index of data sets saved %s, said once and held until one is chosen', async (_case, sources) => {
        await open(sources)
        const applied = model()

        expect(chosenOf(DATA_SETS)).toEqual([])
        expect(button('button.close')).toBeDefined()
        expect(model()).toBe(applied)

        expect(chosenOf(INDEX)).toEqual(['NBR'])
        expect(errorsOf(DATA_SETS)).toEqual([DATA_SETS_REQUIRED])
        expect(inError(SOURCES)).toBe(true)
        for (const gate of [imageGate(), retrieveGate(), annualMosaicGate()]) {
            expect(gate).toMatchObject({withdraw: true, section: SOURCES})
        }

        await toggle(DATA_SETS, dataSetLabel('LANDSAT_8'))
        expect(errorsOf(DATA_SETS)).toEqual([])
        await press('button.apply')

        expect(model().sources).toMatchObject({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'})
        expect(inError(SOURCES)).toBe(false)
        expect(imageGate()).toBe(null)
        expect(annualMosaicGate()).toBe(null)
    })

    // Panels open one at a time: Dates are applied with Sources closed.
    it('leave a blank index as saved, said once to be missing and nothing else, until one is chosen', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: ''})
        const applied = model()

        expect(choicesOf(INDEX)).toEqual(INDEXES.map(label))
        expect(chosenOf(INDEX)).toEqual([])
        expect(errorsOf(INDEX)).toEqual([INDEX_REQUIRED])
        expect(button('button.close')).toBeDefined()
        expect(model()).toBe(applied)

        await toggle(INDEX, 'NBR')
        await press('button.apply')

        expect(model().sources.index).toBe('nbr')
        expect(inError(SOURCES)).toBe(false)
    })

    it('keep data sets none of which may cover the years, said and held, the annual mosaic too, until Dates cover one', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_9']}, index: 'nbr'}, {startYear: 2000, endYear: 2010})

        expect(chosenOf(DATA_SETS)).toEqual([dataSetLabel('LANDSAT_9')])
        expect(errorsOf(DATA_SETS)).toEqual([noOverlap(2000, 2010)])
        for (const gate of [imageGate(), retrieveGate(), annualMosaicGate()]) {
            expect(gate).toMatchObject({withdraw: true, section: SOURCES})
        }

        await press('button.close')
        await applyDates({startYear: 2000, endYear: 2022})
        await openPanel(ID, 'sources')

        expect(errorsOf(DATA_SETS)).toEqual([])
        expect(inError(SOURCES)).toBe(false)
        expect(retrieveGate()).toBe(null)
        expect(annualMosaicGate()).toBe(null)
    })
})

describe('a LandTrendr\'s applied Dates', () => {
    it('may leave no data set chosen covering the years, which marks Sources and holds the change map and annual mosaic', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_9']}, index: 'nbr'}, {startYear: 2021, endYear: 2025}, [])
        expect(inError(SOURCES)).toBe(false)
        expect(annualMosaicGate()).toBe(null)

        await applyDates({startYear: 2000, endYear: 2010})

        expect(model().dates).toEqual({startYear: 2000, endYear: 2010})
        expect(inError(SOURCES)).toBe(true)
        expect(sectionTooltip('sources')).toContain(noOverlap(2000, 2010))
        for (const gate of [imageGate(), annualMosaicGate()]) {
            expect(gate).toMatchObject({withdraw: true, section: SOURCES})
        }
    })
})

describe('editing a LandTrendr\'s Sources', () => {
    it('keeps the index while the data sets are emptied, saying only that they are required, and judges it once they are chosen', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'ndvi'})

        await toggle(DATA_SETS, dataSetLabel('LANDSAT_8'))

        expect(chosenOf(INDEX)).toEqual(['NDVI'])
        expect(errorsOf(INDEX)).toEqual([])
        expect(errorsOf(DATA_SETS)).toEqual([DATA_SETS_REQUIRED])

        await toggle(DATA_SETS, dataSetLabel('LANDSAT_8'))

        expect(chosenOf(INDEX)).toEqual(['NDVI'])
        expect(errorsOf(DATA_SETS)).toEqual([])
    })

    it('sets VV when switching to Radar after removing the last optical dataset', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'})
        await toggle(DATA_SETS, dataSetLabel('LANDSAT_8'))
        expect(chosenOf(DATA_SETS)).toEqual([])
        expect(chosenOf(INDEX)).toEqual(['NBR'])

        await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')

        expect(chosenOf(DATA_SETS)).toEqual([dataSetLabel('SENTINEL_1')])
        expect(chosenOf(MEASURE)).toEqual(['VV'])
        expect(errorsOf(MEASURE)).toEqual([])
        await press('button.apply')
        expect(model().sources).toMatchObject({dataSets: {SENTINEL_1: ['SENTINEL_1']}, index: 'VV'})
    })

    it('keeps an index another data set cannot compute, refusing Apply and Enter until the data set is removed', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'ebbi'})
        const applied = model()

        await toggle(DATA_SETS, dataSetLabel('SENTINEL_2'))

        expect(chosenOf(INDEX)).toEqual(['EBBI'])
        expect(errorsOf(INDEX)).toEqual([thermalLacking({removable: true})])
        expect(button('button.apply').disabled).toBe(true)
        await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
        await act(async () => document.querySelector('form').dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})))
        await settled()
        expect(model()).toBe(applied)
        expect(imageGate()).toBe(null)

        await toggle(DATA_SETS, dataSetLabel('SENTINEL_2'))

        expect(chosenOf(INDEX)).toEqual(['EBBI'])
        expect(errorsOf(INDEX)).toEqual([])
    })

    // Execution intersects the bands of every data set chosen before it filters scenes by date.
    it('judges the index over a data set the dates exclude, repaired by removing it', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_TM'], SENTINEL_2: ['SENTINEL_2']}, index: 'ebbi'}, {startYear: 1985, endYear: 1995})
        expect(errorsOf(INDEX)).toEqual([thermalLacking({removable: true})])

        await toggle(DATA_SETS, dataSetLabel('SENTINEL_2'))
        await press('button.apply')

        expect(model().sources).toMatchObject({dataSets: {LANDSAT: ['LANDSAT_TM']}, index: 'ebbi'})
        expect(inError(SOURCES)).toBe(false)
        expect(retrieveGate()).toBe(null)
    })

    it('is repaired by another index, its Cancel otherwise leaving the model as applied', async () => {
        await open({dataSets: {SENTINEL_2: ['SENTINEL_2']}, index: 'ebbi'})
        const applied = model()

        await toggle(INDEX, 'NBR')
        expect(errorsOf(INDEX)).toEqual([])
        await press('button.cancel')
        expect(model()).toBe(applied)
        await openPanel(ID, 'sources')

        await toggle(INDEX, 'NBR')
        await press('button.apply')

        expect(model().sources.index).toBe('nbr')
        expect(inError(SOURCES)).toBe(false)
    })
})

describe('a native band saved as a LandTrendr\'s index', () => {
    it('stays usable where the data sets carry it', async () => {
        await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'swir1'})

        expect(chosenOf(INDEX)).toEqual(['SWIR1'])
        expect(errorsOf(INDEX)).toEqual([])
        expect(retrieveGate()).toBe(null)
    })

    it('is refused without inputs to name where they cannot', async () => {
        await open({dataSets: {SENTINEL_2: ['SENTINEL_2']}, index: 'thermal'})

        expect(chosenOf(INDEX)).toEqual(['THERMAL'])
        expect(errorsOf(INDEX)).toEqual([unsupported('THERMAL')])
        expect(retrieveGate()).toMatchObject({withdraw: true, section: SOURCES})
    })
})

// The index table's declared inputs, as the shared finding names them, said in the catalogue's words.
describe('what LandTrendr\'s Sources say of an index the data sets cannot compute, in English', () => {
    it('names the input and the data set lacking it, and suggests removing that data set where the rest can run', async () => {
        fake.english = true
        await open({dataSets: {LANDSAT: ['LANDSAT_8'], SENTINEL_2: ['SENTINEL_2']}, index: 'ebbi'})

        expect(errorsOf(english.msg(INDEX))).toEqual([
            'EBBI requires the Thermal band, which Sentinel-2 does not provide. Remove Sentinel-2, or choose another index.'
        ])
    })

    it('suggests another index or data sets providing the input where removing the one lacking it leaves none', async () => {
        fake.english = true
        await open({dataSets: {SENTINEL_2: ['SENTINEL_2']}, index: 'ebbi'})

        expect(errorsOf(english.msg(INDEX))).toEqual([
            'EBBI requires the Thermal band, which Sentinel-2 does not provide. Choose another index or data sets that provide it.'
        ])
    })

    // Processing might repair one native band and data sets another, so neither is offered.
    it('says a native band they cannot provide without a cause, offering another index', async () => {
        fake.english = true
        await open({dataSets: {SENTINEL_2: ['SENTINEL_2']}, index: 'thermal'})

        expect(errorsOf(english.msg(INDEX))).toEqual(['The selected data sets don\'t provide THERMAL. Choose another index.'])
    })
})

describe('the indexes LandTrendr offers', () => {
    it.each([
        ['Landsat', {LANDSAT: LANDSAT}, INDEXES],
        ['Landsat 8 Tier 2', {LANDSAT: ['LANDSAT_8_T2']}, INDEXES],
        ['Sentinel-2', {SENTINEL_2: ['SENTINEL_2']}, INDEXES.filter(index => index !== 'ebbi')],
        ['Landsat 8 and Sentinel-2', {LANDSAT: ['LANDSAT_8'], SENTINEL_2: ['SENTINEL_2']}, INDEXES.filter(index => index !== 'ebbi')]
    ])('are the indexes %s computes, as before, and no other band', async (_case, dataSets, indexes) => {
        await open({dataSets, index: 'nbr'})

        expect(choicesOf(INDEX)).toEqual(indexes.map(label))
    })
})

const ASCENDING = 'process.radarMosaic.panel.options.form.orbits.ascending.label'
const DESCENDING = 'process.radarMosaic.panel.options.form.orbits.descending.label'

it.each([
    ['SENTINEL_1', 'VV', 'VH', [ASCENDING]],
    ['ALOS_2', 'HH', 'HV', [ASCENDING, DESCENDING]]
])('switches an optical recipe to %s and saves a ratio with dominant orbits', async (sensor, co, cross, orbits) => {
    await open({dataSets: {LANDSAT: LANDSAT}, index: 'nbr'})

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    if (sensor === 'ALOS_2') {
        await toggle(DATA_SETS, dataSetLabel(sensor))
    }
    expect(choicesOf(MEASURE)).toEqual(expect.arrayContaining([co, cross, `${co}/${cross}`]))
    expect(choicesOf(MEASURE)).not.toContain('ORBIT')
    expect(chosenOf(MEASURE)).toEqual([co])
    expect(errorsOf(MEASURE)).toEqual([])
    expect(button('button.apply').disabled).toBe(false)
    await toggle(MEASURE, `${co}/${cross}`)
    await press('button.apply')

    expect(model().sources).toMatchObject({dataSets: {[sensor]: [sensor]}, index: `ratio_${co}_${cross}`})
    expect(model().options).toMatchObject({orbitNumbers: 'DOMINANT', corrections: ['SR']})
    expect(annualMosaicGate()).toBe(null)
    await press(PREPROCESS)
    expect(chosenOf(PASSES)).toEqual(orbits)
})

it.each([
    ['inherits the Sentinel-1 default after editing a different Preprocess setting', false, [ASCENDING]],
    ['keeps the passes chosen in Preprocess when switching to Sentinel-1', true, [DESCENDING]]
])('%s', async (_title, choosePasses, expectedPasses) => {
    await open({dataSets: {LANDSAT: LANDSAT}, index: 'nbr'})
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await toggle(DATA_SETS, dataSetLabel('ALOS_2'))
    expect(chosenOf(MEASURE)).toEqual(['HH'])
    await press('button.apply')

    await press(PREPROCESS)
    expect(chosenOf(PASSES)).toEqual([ASCENDING, DESCENDING])
    if (choosePasses) {
        await toggle(PASSES, ASCENDING)
    }
    await toggle('process.radarMosaic.panel.options.form.orbitNumbers.label', 'process.radarMosaic.panel.options.form.orbitNumbers.adjacent.label')
    await press('button.apply')

    await press(SOURCES)
    await toggle(DATA_SETS, dataSetLabel('SENTINEL_1'))
    expect(chosenOf(MEASURE)).toEqual(['VV'])
    await press('button.apply')
    await press(PREPROCESS)

    expect(chosenOf(PASSES)).toEqual(expectedPasses)
    expect(model().options.orbitNumbers).toEqual('ADJACENT')
})

it('remembers custom measures by source and starts a fresh draft after Cancel', async () => {
    await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'ndvi'})
    const saved = model().sources

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenOf(MEASURE)).toEqual(['VV'])
    await toggle(MEASURE, 'VH')
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')
    expect(chosenOf(INDEX)).toEqual(['NDVI'])
    expect(errorsOf(INDEX)).toEqual([])
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenOf(MEASURE)).toEqual(['VH'])

    await press('button.cancel')
    expect(model().sources).toBe(saved)
    await press(SOURCES)
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenOf(MEASURE)).toEqual(['VV'])
})

it('keeps optical and radar minimum magnitudes across applied source changes', async () => {
    await open({dataSets: {LANDSAT: ['LANDSAT_8']}, index: 'nbr'}, undefined, ['sources'], {minMagnitude: 1200})

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await press('button.apply')
    await press(OPTIONS)
    expect(field(RADAR_MAGNITUDE).querySelector('input').value).toBe('0')
    await changeNumber(RADAR_MAGNITUDE, 3)
    await press('button.apply')

    await press(SOURCES)
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')
    await press('button.apply')
    await press(OPTIONS)
    expect(field(OPTICAL_MAGNITUDE).querySelector('input').value).toBe('1200')
    await changeNumber(OPTICAL_MAGNITUDE, 1300)
    await press('button.apply')

    await press(SOURCES)
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await press('button.apply')
    await press(OPTIONS)
    expect(field(RADAR_MAGNITUDE).querySelector('input').value).toBe('3')
    await press('button.close')

    await press(SOURCES)
    await toggle(DATA_SETS, dataSetLabel('ALOS_2'))
    await press('button.apply')
    await press(OPTIONS)
    expect(field(RADAR_MAGNITUDE).querySelector('input').value).toBe('3')
    expect(model().landTrendrOptions).toMatchObject({minMagnitude: 1300, radarMinMagnitude: 3})
})

const ID = 'landtrendr-1'
const SOURCES = 'process.landTrendr.panel.sources.button'
const OPTIONS = 'process.landTrendr.panel.options.button'
const DATA_SETS = 'process.landTrendr.panel.sources.form.dataSets.label'
const INDEX = 'process.landTrendr.panel.sources.form.index.label'
const MEASURE = 'process.landTrendr.panel.sources.form.radarMeasure.label'
const PREPROCESS = 'process.timeSeries.panel.preprocess.button'
const PASSES = 'process.radarMosaic.panel.options.form.orbits.label'
const OPTICAL_MAGNITUDE = 'process.landTrendr.panel.options.form.minMagnitude.label'
const RADAR_MAGNITUDE = 'process.landTrendr.panel.options.form.radarMinMagnitude.label'
const LISTING = [{id: ID, name: 'LandTrendr', type: 'LANDTRENDR', revision: 1}]
const LANDSAT = ['LANDSAT_9', 'LANDSAT_8', 'LANDSAT_7', 'LANDSAT_TM']
const INDEXES = ['ndvi', 'ndmi', 'ndwi', 'mndwi', 'ndfi', 'evi', 'evi2', 'savi', 'nbr', 'mvi', 'ui', 'ndbi', 'ibi', 'nbi', 'ebbi', 'bui', 'kndvi']

const INDEX_REQUIRED = 'process.landTrendr.panel.sources.form.index.required'
const DATA_SETS_REQUIRED = 'process.landTrendr.panel.sources.form.dataSets.required'
const unsupported = index => `process.landTrendr.panel.sources.form.index.unsupported ${JSON.stringify({index})}`
// EBBI's thermal input, which Sentinel-2 lacks, in the words suggesting its removal where `removable`.
const thermalLacking = ({removable} = {}) => {
    const facts = {index: 'EBBI', bands: 'bands.thermal', count: 1, dataSets: 'sources.dataSets.SENTINEL_2.name', dataSetCount: 1}
    return removable
        ? `process.landTrendr.panel.sources.form.index.removeDataSets ${JSON.stringify({...facts, removable: facts.dataSets})}`
        : `process.landTrendr.panel.sources.form.index.missingInputs ${JSON.stringify(facts)}`
}
const noOverlap = (startYear, endYear) => `process.source.dataSets.noPeriodOverlap ${JSON.stringify({period: format.yearRange(startYear, endYear)})}`

const label = index => index.toUpperCase()
const dataSetLabel = dataSet => `sources.dataSets.${dataSet}.label`

// Over Landsat surface reflectance, with the options and LandTrendr settings a new recipe starts with.
const landTrendrRecipe = (sources, dates, fitOptions) => ({
    id: ID,
    type: 'LANDTRENDR',
    title: 'LandTrendr',
    revision: 1,
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates,
        sources: {cloudPercentageThreshold: 75, ...sources},
        options: {corrections: ['SR'], cloudBuffer: 0},
        landTrendrOptions: {...defaultModel.landTrendrOptions, ...fitOptions}
    },
    ui: {initialized: true}
})

const model = () => selectFrom(store.getState(), ['process.loadedRecipes', ID, 'model'])

const applied = () => selectFrom(store.getState(), ['process.loadedRecipes', ID])

const gateArgs = () => ({state: store.getState(), recipe: applied(), evidenceOwnerOf: id => runtime.evidenceOwnerOf(id), heldFor: key => runtime.heldFor(key), now: Date.now()})

const retrieveGate = () => retrieveAvailability(gateArgs()).gate

const imageGate = () => requestGate({...gateArgs(), operation: 'IMAGE_OUTPUT'})

// What the map layer showing a year's mosaic is held to, read as its selector reads it (recipeImageLayer.jsx).
const annualMosaicGate = () => mapProductGate({...gateArgs(), product: layerProduct(applied(), {visualizationType: 'mosaics', year: 2020})})

const field = label => document.querySelector(`[data-label="${label}"]`)

// The choices a field offers, by name: its buttons but the one marking its errors.
const choiceButtons = label => [...field(label).querySelectorAll('button')].filter(button => !button.closest('[data-feedback]'))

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

// What a section's toolbar button says of it, as its tooltip would while the panel is closed.
const sectionTooltip = id => [sections.mark(id).problem].flat().map(tooltipText).filter(line => typeof line === 'string').join(' | ')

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

const toggle = async (label, choice) => {
    await act(async () => choiceButtons(label).find(({textContent}) => textContent === choice).click())
    await settled()
}

const changeNumber = async (label, value) => {
    const input = field(label).querySelector('input')
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value))
        input.dispatchEvent(new Event('input', {bubbles: true}))
    })
    await settled()
}

// Dates as their panel's Apply commits them.
const applyDates = async dates => {
    await act(async () => actionBuilder('APPLY_DATES').set(['process.loadedRecipes', ID, 'model.dates'], dates).dispatch())
    await settled()
}

// A store change the panel renders again for, unrelated to its fields.
const rerender = async () => {
    await act(async () => actionBuilder('UNRELATED').set(['process', 'unrelated'], Date.now()).dispatch())
    await settled()
}

const SectionMarkProbe = withSectionMarks()(({sectionMark}) => {
    sections.mark = sectionMark
    return null
})

const RuntimeProbe = withSourceRuntime()(({sourceRuntime}) => {
    runtime = sourceRuntime
    return null
})

// The panels open now, the recipe's root rendered again over the session as it stands.
const show = async panels => {
    await act(async () => root.render(recipeTree()))
    for (const panel of panels) {
        await openPanel(ID, panel)
    }
    await settled()
}

const recipeTree = () => (
    <Provider store={store}>
        <SourceRuntimeProvider>
            <RuntimeProbe/>
            <PortalContainer/>
            <PortalContainer id='test-portal'/>
            <PortalContext id='test-portal'>
                <EventShield>
                    <PanelRecipe id={ID}>
                        <SectionMarkProbe/>
                        <Root/>
                    </PanelRecipe>
                </EventShield>
            </PortalContext>
        </SourceRuntimeProvider>
    </Provider>
)

async function open(sources, dates = {startYear: 2000, endYear: 2025}, panels = ['sources'], fitOptions) {
    const recipe = landTrendrRecipe(sources, dates, fitOptions)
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
    openStoredRecipe(store, fake.storage, ID, {ui: recipe.ui})
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await show(panels)
}

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
