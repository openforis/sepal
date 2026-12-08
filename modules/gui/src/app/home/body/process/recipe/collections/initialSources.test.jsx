import _ from 'lodash'
import React, {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject, throwError} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {actionBuilder} from '~/action-builder'
import {duplicateRecipe, setInitialized} from '~/app/home/body/process/recipe'
import * as changeReference from '~/app/home/body/process/recipe/changeAlerts/panels/reference/reference'
import * as mosaicAoi from '~/app/home/body/process/recipe/mosaic/panels/aoi/aoi'
import {Recipe, recipe as recipeRoot} from '~/app/home/body/process/recipeContext'
import {registerPanelRecipeTypes, stubPanelApi, stubPanelFunctions} from '~/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {initializeRecipe} from '~/app/home/body/process/recipeSession/recipeCache'
import {disposeInstalledSessions, installStore, openStoredRecipe} from '~/app/home/body/process/recipeSession/recipeSession.test.fixtures'
import {recipeStorage} from '~/app/home/body/process/recipeSession/recipeStorage.test.fixtures'
import {SourceRuntimeProvider} from '~/app/home/body/process/sourceRuntime/sourceRuntimeContext'
import * as mapView from '~/app/home/map/map'
import {compose} from '~/compose'
import * as events from '~/eventPublisher'
import format from '~/format'
import {selectFrom} from '~/stateUtils'
import {stubMessages} from '~/stubMessages.test.fixtures'
import {withActivatable} from '~/widget/activation/activatable'
import {ActivationContext} from '~/widget/activation/activationContext'
import {withActivators} from '~/widget/activation/activator'
import {EventShield} from '~/widget/eventShield'
import {Notifications} from '~/widget/notifications'
import {PanelWizard, withPanelWizard} from '~/widget/panelWizard'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {TabContext} from '~/widget/tabs/tabContext'
import * as tooltip from '~/widget/tooltip'
import {tooltipText} from '~/widget/tooltip.test.fixtures'

import * as aoiLayer from '../map/aoi'
import * as layerSources from '../map/recipeImageLayerSource'

// A new recipe's Sources start from the data sets its type prefers, as far as the years its execution reads let them
// contribute: those that may, or else the first of their collection type that may, or else none, to be chosen. The set-up
// wizard proposes them as it first opens Sources, over the dates its earlier steps committed, and commits them only as it
// leaves Sources. Once committed, Sources keep what they hold whatever the dates become, and a recipe already set up -
// loaded or copied - opens with what it holds. The type registrations, their default models and Sources panels, the
// wizard, activation, forms, store and source runtime are real. Each type is also created through its own root, toolbar
// and Dates panel, which render before Sources hold any data set; elsewhere the steps before Sources stand in for AOI and
// Dates, committing the dates their panel would.

const PLANET_ASSET = 'users/x/planet-daily'
const PLANET_METADATA = {type: 'ImageCollection', bands: []}
const EMPTY_CATALOG = {community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}}
const fake = {dates: null, storage: null, catalog$: null, planetMetadata$: null}
stubPanelApi(() => ({
    gee: {
        bands$: () => of([]),
        assetVersions$: ({ids}) => of({assets: ids.map(id => ({id, type: 'IMAGE', version: 'v1'}))}),
        assetMetadata$: ({asset}) => asset === PLANET_ASSET
            ? fake.planetMetadata$ ?? of(PLANET_METADATA)
            : of({type: 'Image', bands: []}),
        datasets$: () => fake.catalog$ ?? of(EMPTY_CATALOG)
    },
    recipe: {load$: id => fake.storage.load$(id), loadAll$: () => of([]), save$: request => fake.storage.save$(request)}
}))
stubMessages((key, values) => {
    const text = [key].flat().join('.')
    return values && Object.keys(values).length ? `${text} ${JSON.stringify(values)}` : text
})
stubPanelFunctions(Notifications, {error: () => {}})
stubPanelFunctions(events, {publishEvent: () => {}})
// The roots' maps and their layers: the toolbars and panels are what is looked at. The AOI and Change Alerts' Reference
// panels, which need a map or a reference read, are set-up steps that commit what their panels would.
stubPanelFunctions(mapView, {Map: ({children}) => children})
stubPanelFunctions(aoiLayer, {Aoi: () => null})
stubPanelFunctions(layerSources, {initializeLayers: () => {}})
const stepPanel = id => compose(
    ({panelWizard}) => panelWizard?.next ? <button type='button' onClick={panelWizard.next}>{`${id}.next`}</button> : null,
    withActivatable({id, policy: () => ({_: 'disallow'})}),
    withPanelWizard()
)
stubPanelFunctions(mosaicAoi, {Aoi: stepPanel('aoi')})
stubPanelFunctions(changeReference, {Reference: stepPanel('reference')})
// A tooltip's text is rendered where it is attached, to be read without hovering.
stubPanelFunctions(tooltip, {
    Tooltip: ({msg, disabled, children}) => !disabled && [msg].flat().map(tooltipText).some(line => typeof line === 'string')
        ? <span data-tooltip={JSON.stringify([msg].flat().map(tooltipText).filter(line => typeof line === 'string'))}>{children}</span>
        : children
})

const L9 = 'LANDSAT_9'
const L8 = 'LANDSAT_8'
const L7 = 'LANDSAT_7'
const TM = 'LANDSAT_TM'
const S2 = 'SENTINEL_2'
const BREAKPOINT_BANDS = 'process.ccdc.panel.sources.form.breakpointBands.label'
const PHENOLOGY_BAND = 'process.phenology.panel.sources.form.band.label'

// Each type, the Sources panel it sets up, its default model, and the dates its Dates panel commits for the years `from`
// to `to`.
const TYPES = [
    {
        type: 'MOSAIC', registration: await import('../opticalMosaic/opticalMosaic'), panel: await import('../opticalMosaic/panels/sources/sources'),
        defaults: await import('../opticalMosaic/opticalMosaicRecipe'), dataSets: 'process.changeAlerts.panel.sources.form.dataSets.label',
        datesPath: 'dates', datesFor: (from, to) => ({type: 'YEARLY_TIME_SCAN', targetDate: `${from}-07-01`, seasonStart: `${from}-01-01`, seasonEnd: `${to + 1}-01-01`, yearsBefore: 0, yearsAfter: 0}),
        preferred: [L9, L8], firstStep: 'aoi', created: [L9, L8]
    },
    {
        type: 'TIME_SERIES', registration: await import('../timeSeries/timeSeries'), panel: await import('../timeSeries/panels/sources/sources'),
        defaults: await import('../timeSeries/timeSeriesRecipe'), dataSets: 'process.ccdc.panel.sources.form.dataSets.label',
        datesPath: 'dates', datesFor: (from, to) => ({startDate: `${from}-01-01`, endDate: `${to + 1}-01-01`}),
        preferred: [L9, L8, L7, TM], firstStep: 'aoi', created: [L9, L8, L7, TM]
    },
    {
        type: 'CCDC', registration: await import('../ccdc/ccdc'), panel: await import('../ccdc/panels/sources/sources'),
        defaults: await import('../ccdc/ccdcRecipe'), dataSets: 'process.ccdc.panel.sources.form.dataSets.label',
        datesPath: 'dates', datesFor: (from, to) => ({startDate: `${from}-01-01`, endDate: `${to + 1}-01-01`}),
        preferred: [L9, L8, L7, TM], firstStep: 'aoi', created: [L9, L8, L7, TM]
    },
    {
        type: 'PHENOLOGY', registration: await import('../phenology/phenology'), panel: await import('../phenology/panels/sources/sources'),
        defaults: await import('../phenology/phenologyRecipe'), dataSets: 'process.phenology.panel.sources.form.dataSets.label',
        datesPath: 'dates', datesFor: (from, to) => ({fromYear: from, toYear: to}),
        preferred: [L8], firstStep: 'aoi', created: [L8]
    },
    {
        type: 'LANDTRENDR', registration: await import('../landTrendr/landTrendr'), panel: await import('../landTrendr/panels/sources/sources'),
        defaults: await import('../landTrendr/landTrendrRecipe'), dataSets: 'process.landTrendr.panel.sources.form.dataSets.label',
        datesPath: 'dates', datesFor: (from, to) => ({startYear: from, endYear: to}),
        preferred: [L9, L8, L7, TM], firstStep: 'aoi', created: [L9, L8, L7, TM]
    },
    {
        // Monitoring the first half of `to`, calibrated from the start of `from`.
        type: 'CHANGE_ALERTS', registration: await import('../changeAlerts/changeAlerts'), panel: await import('../changeAlerts/panels/sources/sources'),
        defaults: await import('../changeAlerts/changeAlertsRecipe'), dataSets: 'process.changeAlerts.panel.sources.form.dataSets.label',
        datesPath: 'date', datesFor: (from, to) => ({
            monitoringEnd: `${to}-07-01`, monitoringDuration: 6, monitoringDurationUnit: 'months', calibrationDuration: to - from, calibrationDurationUnit: 'years'
        }),
        // Its Date panel starts monitoring months up to today, which Landsat 4-5 never covered, nor Landsat 7, whose
        // collections end in January 2024.
        preferred: [L9, L8, L7, TM, S2], firstStep: 'reference', created: [L9, L8, S2]
    }
]
const radarMosaic = {
    type: 'RADAR_MOSAIC',
    registration: await import('../radarMosaic/radarMosaic'),
    defaults: await import('../radarMosaic/radarMosaicRecipe'),
    panel: await import('../radarMosaic/panels/sources/sources'),
    dataSets: 'process.radarMosaic.panel.sources.form.sensor.label'
}
registerPanelRecipeTypes(() => [...TYPES, radarMosaic].map(({registration}) => registration.default()))

const ID = 'recipe-1'
const AOI = {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]}

let root, container, store, rendered, Root

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    fake.dates = null
    fake.catalog$ = null
    fake.planetMetadata$ = null
    disposeInstalledSessions()
})

it('replaces the implicit Sentinel-1 source of a saved Radar Mosaic with ALOS-2', async () => {
    const {dates, options} = _.cloneDeep(radarMosaic.defaults.defaultModel)
    const recipe = {
        id: ID, type: radarMosaic.type, title: 'Radar Mosaic', revision: 1,
        model: {aoi: AOI, dates, options}
    }
    await openSources(radarMosaic, recipe)

    expect(chosenOf(radarMosaic)).toEqual(['SENTINEL_1'])
    await toggle(radarMosaic, 'ALOS_2')
    expect(chosenOf(radarMosaic)).toEqual(['ALOS_2'])
    await press('button.apply')

    expect(applied().model.sources).toEqual({sensor: 'ALOS_2'})
})

it('chooses a single radar sensor for Time Series in the setup wizard', async () => {
    const timeSeries = TYPES.find(({type}) => type === 'TIME_SERIES')
    await create(timeSeries)
    await setUpToSources(timeSeries.datesFor(2024, 2024))

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenOf(timeSeries)).toEqual(['SENTINEL_1'])
    await toggle(timeSeries, 'ALOS_2')
    expect(chosenOf(timeSeries)).toEqual(['ALOS_2'])
    await press('button.done')

    expect(applied().model.sources.dataSets).toEqual({ALOS_2: ['ALOS_2']})
})

it.each([
    ['SENTINEL_1', 'VV', {minObservations: 6, chiSquareProbability: 0.9, minNumOfYearsScaler: 1.33, lambda: 20, maxIterations: 25000}],
    ['ALOS_2', 'HH', {minObservations: 3, chiSquareProbability: 0.95, minNumOfYearsScaler: 1, lambda: 30, maxIterations: 10000}]
])('starts a new %s CCDC on dominant orbits with the sensor\'s Moderate preset', async (sensor, band, preset) => {
    const ccdc = TYPES.find(({type}) => type === 'CCDC')
    await create(ccdc)
    await setUpToSources(ccdc.datesFor(2018, 2024))

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    if (sensor === 'ALOS_2') {
        await toggle(ccdc, sensor)
    }
    expect(chosenOf(ccdc)).toEqual([sensor])
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual([band])
    await press('button.done')

    expect(applied().model.sources).toMatchObject({dataSets: {[sensor]: [sensor]}, breakpointBands: [band]})
    expect(applied().model.options.orbitNumbers).toBe('DOMINANT')
    expect(applied().model.ccdcOptions).toMatchObject({dateFormat: 1, ...preset})
})

it('keeps CCDC defaults through the Optical, Radar and Planet switches until Done', async () => {
    const ccdc = typeOf('CCDC')
    await create(ccdc)
    await setUpToSources(ccdc.datesFor(2018, 2024))
    const saved = applied().model

    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['ndfi'])
    for (const [type, bands] of [
        ['RADAR', ['VV']],
        ['PLANET', ['ndvi']],
        ['RADAR', ['VV']],
        ['OPTICAL', ['ndfi']],
        ['PLANET', ['ndvi']],
        ['RADAR', ['VV']]
    ]) {
        await press(`process.ccdc.panel.sources.form.dataSetTypes.${type}`)
        expect(chosenBands(BREAKPOINT_BANDS)).toEqual(bands)
        expect(field(BREAKPOINT_BANDS).querySelector('[data-feedback="error"]')).toBeNull()
        expect(button('button.done').disabled).toBe(false)
        expect(applied().model).toBe(saved)
    }

    await press('button.done')
    expect(applied().model.sources).toMatchObject({dataSets: {SENTINEL_1: ['SENTINEL_1']}, breakpointBands: ['VV']})
})

it('restores the full CCDC break band selections after a valid Wizard Back and Next', async () => {
    const ccdc = typeOf('CCDC')
    await create(ccdc)
    await setUpToSources(ccdc.datesFor(2018, 2024))
    await press('ndvi')
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await press('VV')
    await press('VH')
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')
    expect(chosenBands(BREAKPOINT_BANDS).sort()).toEqual(['ndfi', 'ndvi'])

    await press('button.back')
    expect(applied().model.sources.breakpointBands).toEqual(['ndfi', 'ndvi'])
    await press('dates.next')
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')

    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['VH'])
    await press('button.done')
    expect(applied().model.sources).toMatchObject({dataSets: {SENTINEL_1: ['SENTINEL_1']}, breakpointBands: ['VH']})
})

it('discards source selections made since the last valid submission on an invalid Wizard Back', async () => {
    const ccdc = typeOf('CCDC')
    await create(ccdc)
    await setUpToSources(ccdc.datesFor(2018, 2024))
    await press('ndvi')
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await press('VV')
    expect(button('button.done').disabled).toBe(true)

    await press('button.back')
    expect(applied().model.sources.dataSets).toBeUndefined()
    await press('dates.next')

    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['ndfi'])
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['VV'])
})

it('restores a custom Optical NDVI choice after using a different Planet break band', async () => {
    const ccdc = typeOf('CCDC')
    const recipe = savedRecipe(ccdc, [L8], ccdc.datesFor(2018, 2024))
    recipe.model.sources.breakpointBands = ['ndvi']
    await openSources(ccdc, recipe)

    await press('process.ccdc.panel.sources.form.dataSetTypes.PLANET')
    await press('ndvi')
    await press('evi')
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')

    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['ndvi'])
    await press('process.ccdc.panel.sources.form.dataSetTypes.PLANET')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['evi'])
})

it.each([
    {result: 'succeeds', metadata$: of(PLANET_METADATA), disabled: false, appliedBands: ['ndvi', 'evi']},
    {result: 'fails', metadata$: throwError(() => new Error('Asset not found')), disabled: true, appliedBands: ['ndvi']}
])('waits for validation of a restored Planet asset and guards Apply when it $result', async ({metadata$, disabled, appliedBands}) => {
    const ccdc = typeOf('CCDC')
    const recipe = savedRecipe(ccdc, [L8], ccdc.datesFor(2018, 2024))
    Object.assign(recipe.model.sources, {
        dataSetType: 'PLANET', dataSets: {PLANET: ['DAILY']}, assets: [PLANET_ASSET], breakpointBands: ['ndvi']
    })
    await openSources(ccdc, recipe)
    const saved = applied().model.sources

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    const catalog$ = new Subject()
    fake.catalog$ = catalog$
    fake.planetMetadata$ = metadata$
    await press('process.ccdc.panel.sources.form.dataSetTypes.PLANET')
    expect(catalog$.observed).toBe(true)
    await press('evi')

    expect(button('button.apply').disabled).toBe(true)
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})))
    expect(applied().model.sources).toBe(saved)

    await act(async () => {
        catalog$.next(EMPTY_CATALOG)
        catalog$.complete()
    })
    await settled()

    expect(button('button.apply').disabled).toBe(disabled)
    await press('button.apply')
    expect(applied().model.sources).toMatchObject({
        dataSets: {PLANET: ['DAILY']}, assets: [PLANET_ASSET], breakpointBands: appliedBands
    })
})

it.each([
    ['CCDC', 'ccdc', {breakpointBands: ['ndvi']}],
    ['PHENOLOGY', 'phenology', {band: 'evi'}]
])('returns to a clean %s Sources form after revalidating the restored Planet asset', async (type, prefix, bands) => {
    const recipeType = typeOf(type)
    const recipe = savedRecipe(recipeType, [L8], recipeType.datesFor(2018, 2024))
    Object.assign(recipe.model.sources, {
        dataSetType: 'PLANET', dataSets: {PLANET: ['DAILY']}, assets: [PLANET_ASSET], ...bands
    })
    await openSources(recipeType, recipe)
    const saved = applied().model.sources

    await press(`process.${prefix}.panel.sources.form.dataSetTypes.RADAR`)
    await press(`process.${prefix}.panel.sources.form.dataSetTypes.PLANET`)

    expect(button('button.apply')).toBeUndefined()
    expect(button('button.cancel')).toBeUndefined()
    expect(button('button.close')).toBeDefined()
    expect(applied().model.sources).toBe(saved)
})

it('returns to a clean Sources form when switching from Optical to Radar and back without edits', async () => {
    const ccdc = typeOf('CCDC')
    await openSources(ccdc, savedRecipe(ccdc, [L8], ccdc.datesFor(2018, 2024)))

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')

    expect(button('button.apply')).toBeUndefined()
    expect(button('button.close')).toBeDefined()
})

it('keeps saved radar orbit choices when CCDC changes sensors', async () => {
    const ccdc = TYPES.find(({type}) => type === 'CCDC')
    const recipe = savedRecipe(ccdc, [L8], ccdc.datesFor(2018, 2024))
    Object.assign(recipe.model.sources, {
        dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, breakpointBands: ['VV']
    })
    const orbitChoices = {orbitNumbers: 'ALL', orbits: ['DESCENDING']}
    Object.assign(recipe.model.options, orbitChoices)
    await openSources(ccdc, recipe)

    await toggle(ccdc, 'ALOS_2')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['HH'])
    await press('button.apply')

    expect(appliedDataSets()).toEqual(['ALOS_2'])
    expect(applied().model.sources.breakpointBands).toEqual(['HH'])
    expect(applied().model.options).toMatchObject(orbitChoices)
})

it('keeps separate CCDC break band lists for Sentinel-1 and ALOS-2', async () => {
    const ccdc = TYPES.find(({type}) => type === 'CCDC')
    const recipe = savedRecipe(ccdc, [L8], ccdc.datesFor(2018, 2024))
    Object.assign(recipe.model.sources, {
        dataSetType: 'RADAR', dataSets: {SENTINEL_1: ['SENTINEL_1']}, breakpointBands: ['VV', 'orbit']
    })
    await openSources(ccdc, recipe)

    await toggle(ccdc, 'ALOS_2')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['HH'])
    await press('HV')
    await toggle(ccdc, 'SENTINEL_1')
    expect(chosenBands(BREAKPOINT_BANDS).sort()).toEqual(['VV', 'orbit'])
    await toggle(ccdc, 'ALOS_2')

    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['HH', 'HV'])
})

it('uses ALOS-2 and commits its default break band on Wizard Back when only ALOS-2 covers the dates', async () => {
    const ccdc = TYPES.find(({type}) => type === 'CCDC')
    await create(ccdc)
    await setUpToSources({startDate: '2014-08-15', endDate: '2014-09-15'})

    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')

    expect(enabledOf(ccdc)).toEqual(['ALOS_2'])
    expect(chosenOf(ccdc)).toEqual(['ALOS_2'])
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['HH'])
    expect(applied().model.sources.dataSets).toBeUndefined()
    await press('button.back')

    expect(applied().model.sources).toMatchObject({dataSets: {ALOS_2: ['ALOS_2']}, breakpointBands: ['HH']})
    expect(button('dates.next')).toBeDefined()
})

it('leaves Radar empty when its dates have no eligible dataset and chooses a band on Planet', async () => {
    const ccdc = TYPES.find(({type}) => type === 'CCDC')
    await create(ccdc)
    await setUpToSources(ccdc.datesFor(1990, 1991))
    await press('process.ccdc.panel.sources.form.dataSetTypes.RADAR')

    expect(enabledOf(ccdc)).toEqual([])
    expect(chosenOf(ccdc)).toEqual([])
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual([])
    expect(button('button.done').disabled).toBe(true)

    await press('process.ccdc.panel.sources.form.dataSetTypes.PLANET')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['ndvi'])
    await press('process.ccdc.panel.sources.form.dataSetTypes.OPTICAL')
    expect(chosenBands(BREAKPOINT_BANDS)).toEqual(['ndfi'])
})

it('switches the Phenology default from EVI to VV without adding ALOS-2 to its catalogue', async () => {
    const phenology = TYPES.find(({type}) => type === 'PHENOLOGY')
    await create(phenology)
    await setUpToSources(phenology.datesFor(2018, 2024))

    await press('process.phenology.panel.sources.form.dataSetTypes.RADAR')

    expect(enabledOf(phenology)).toEqual(['SENTINEL_1'])
    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['VV'])
    await press('button.done')

    expect(applied().model.sources).toMatchObject({dataSets: {SENTINEL_1: ['SENTINEL_1']}, band: 'VV'})
})

it('selects EVI for Planet when a Phenology draft switches from Optical to Radar to Planet', async () => {
    const phenology = typeOf('PHENOLOGY')
    await create(phenology)
    await setUpToSources(phenology.datesFor(2018, 2024))

    await press('process.phenology.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['VV'])
    await press('process.phenology.panel.sources.form.dataSetTypes.PLANET')

    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['evi'])
    expect(field(PHENOLOGY_BAND).querySelector('[data-feedback="error"]')).toBeNull()
    await press('button.done')
    expect(applied().model.sources).toMatchObject({dataSets: {PLANET: ['NICFI']}, band: 'evi'})
})

it('remembers an explicit Planet EVI selection separately from the Radar and Optical selections', async () => {
    const phenology = typeOf('PHENOLOGY')
    await create(phenology)
    await setUpToSources(phenology.datesFor(2018, 2024))

    await press('ndvi')
    await press('process.phenology.panel.sources.form.dataSetTypes.PLANET')
    await press('ndvi')
    await press('evi')
    await press('process.phenology.panel.sources.form.dataSetTypes.RADAR')
    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['VV'])
    await press('process.phenology.panel.sources.form.dataSetTypes.PLANET')
    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['evi'])
    await press('process.phenology.panel.sources.form.dataSetTypes.OPTICAL')
    expect(chosenBands(PHENOLOGY_BAND)).toEqual(['ndvi'])
})

it.each([
    ['CCDC', 'process.ccdc.panel.sources.form.dataSetTypes.RADAR', BREAKPOINT_BANDS, 'breakpointBands', ['VV']],
    ['PHENOLOGY', 'process.phenology.panel.sources.form.dataSetTypes.RADAR', PHENOLOGY_BAND, 'band', 'VV']
])('sets VV in %s when switching to Radar after removing the last optical dataset', async (type, radar, bandLabel, bandField, band) => {
    const t = typeOf(type)
    await openSources(t, savedRecipe(t, [L8], t.datesFor(2018, 2024)))
    await toggle(t, L8)
    expect(chosenOf(t)).toEqual([])

    await press(radar)

    expect(chosenOf(t)).toEqual(['SENTINEL_1'])
    expect(chosenBands(bandLabel)).toEqual(['VV'])
    await press('button.apply')
    expect(applied().model.sources[bandField]).toEqual(band)
})

describe.each(TYPES)('a new $type', t => {
    it('starts Sources over its default dates with the data sets it prefers', async () => {
        await create(t)

        await setUpToSources()

        expect(chosenOf(t)).toEqual(t.preferred)
        expect(errorsOf(t)).toEqual([])
    })

    it('starts Sources, over historical dates chosen first, with the preferred data sets that may contribute then', async () => {
        await create(t)

        await setUpToSources(t.datesFor(1990, 1995))

        expect(chosenOf(t)).toEqual([TM])
        expect(errorsOf(t)).toEqual([])
    })

    it('commits nothing by opening Sources', async () => {
        await create(t)
        await setUpToSources(t.datesFor(1990, 1995))

        expect(applied().model.sources.dataSets).toBeUndefined()
        expect(applied().ui.initialized).toBeFalsy()
    })

    it('starts Sources empty, to be chosen, where none of their collection type may contribute', async () => {
        await create(t)

        await setUpToSources(t.datesFor(1975, 1980))

        expect(chosenOf(t)).toEqual([])
        expect(enabledOf(t)).toEqual([])
        expect(button('button.done').disabled).toBe(true)
        expect(applied().model.sources.dataSets).toBeUndefined()
    })

    it('leaves an edited draft as edited, and one emptied empty', async () => {
        await create(t)
        await setUpToSources()

        await toggle(t, L8)
        await rerender()
        expect(chosenOf(t)).toEqual(t.preferred.filter(dataSet => dataSet !== L8))

        for (const dataSet of chosenOf(t)) {
            await toggle(t, dataSet)
        }
        await rerender()
        expect(chosenOf(t)).toEqual([])
        expect(button('button.done').disabled).toBe(true)
        expect(applied().model.sources.dataSets).toBeUndefined()
    })
})

// Change Alerts' Sources are finished once a reference offers a band, which is not set up here.
describe.each(TYPES.filter(t => t.type !== 'CHANGE_ALERTS'))('a new $type finishing set-up', t => {
    it('commits what Sources propose as the wizard finishes', async () => {
        await create(t)
        await setUpToSources(t.datesFor(1990, 1995))

        await press('button.done')

        expect(appliedDataSets()).toEqual([TM])
        expect(applied().ui.initialized).toBe(true)
    })

    it('keeps what Sources committed going back, whatever Dates become before returning', async () => {
        await create(t)
        await setUpToSources(t.datesFor(2010, 2022))
        const committed = chosenOf(t)

        await press('button.back')
        await commitDatesAndNext(t.datesFor(2013, 2014))

        expect(appliedDataSets()).toEqual(committed)
        expect(chosenOf(t)).toEqual(committed)
        expect(errorsOf(t)).toEqual([])
        await press('button.done')
        expect(appliedDataSets()).toEqual(committed)
    })

    it('keeps what Sources committed where Dates then leave none able to contribute, holding Done', async () => {
        await create(t)
        await setUpToSources(t.datesFor(2015, 2022))
        const committed = chosenOf(t)

        await press('button.back')
        await commitDatesAndNext(t.datesFor(1990, 1995))

        expect(chosenOf(t)).toEqual(committed)
        expect(errorsOf(t)).toEqual([noOverlap(1990, 1995)])
        expect(button('button.done').disabled).toBe(true)
    })
})

// Through the type's own root, toolbar and Dates panel, over the dates its Dates panel starts with.
describe.each(TYPES)('a new $type created through its own root', t => {
    it('reaches Sources, starting them with the data sets it prefers as far as those dates let them contribute', async () => {
        await createThroughRoot(t)

        await press(`${t.firstStep}.next`)
        await press('button.next')

        expect(chosenOf(t)).toEqual(t.created)
        expect(applied().model.sources.dataSets).toBeUndefined()
    })
})

// Change Alerts' Sources are finished once a reference offers a band, which is not set up here.
describe.each(TYPES.filter(t => t.type !== 'CHANGE_ALERTS'))('a new $type set up through its own root', t => {
    it('finishes set-up holding what Sources proposed', async () => {
        await createThroughRoot(t)
        await press('aoi.next')
        await press('button.next')

        await press('button.done')

        expect(appliedDataSets()).toEqual(t.created)
        expect(applied().ui.initialized).toBe(true)
    })
})

describe('falling back from preferred data sets that may not contribute', () => {
    it.each([
        ['MOSAIC', 1990, 1990, [TM]],
        ['PHENOLOGY', 2005, 2006, [L7]],
        ['PHENOLOGY', 1990, 1991, [TM]]
    ])('a new %s for %s to %s starts with the first optical data set that may', async (type, from, to, expected) => {
        const t = typeOf(type)
        await create(t)

        await setUpToSources(t.datesFor(from, to))

        expect(chosenOf(t)).toEqual(expected)
        expect(errorsOf(t)).toEqual([])
    })
})

// Days, not years: after Landsat 4-5's last acquisition under SR, 5 May 2012, and before Landsat 8's first, 18 March 2013,
// neither is proposed, whatever their years.
describe('proposing data sets for a period between Landsat 4-5\'s imagery and Landsat 8\'s', () => {
    it.each([
        ['CCDC', {startDate: '2012-06-01', endDate: '2013-03-18'}],
        ['CHANGE_ALERTS', {monitoringEnd: '2013-02-01', monitoringDuration: 2, monitoringDurationUnit: 'months', calibrationDuration: 3, calibrationDurationUnit: 'months'}]
    ])('a new %s starts with Landsat 7 alone', async (type, dates) => {
        const t = typeOf(type)
        await create(t)

        await setUpToSources(dates)

        expect(chosenOf(t)).toEqual([L7])
        expect(errorsOf(t)).toEqual([])
    })
})

describe.each(TYPES)('a $type already set up', t => {
    const OLD_PRESET = [L9, L8, L7, TM]

    it('opens Sources loaded with what it holds, even the data sets new recipes once started with, saying nothing of those the dates exclude while one may contribute', async () => {
        await openSources(t, initializeRecipe(savedRecipe(t, OLD_PRESET, t.datesFor(1990, 1995))))
        const model = applied().model

        expect(chosenOf(t)).toEqual(OLD_PRESET)
        expect(errorsOf(t)).toEqual([])
        expect(button('button.apply')).toBeUndefined()
        expect(applied().model).toBe(model)
    })

    it('opens Sources copied with what the original holds', async () => {
        await open(t, null)
        await act(async () => duplicateRecipe(initializeRecipe(savedRecipe(t, OLD_PRESET, t.datesFor(1990, 1995)))))
        await render(selectFrom(store.getState(), 'process.selectedTabId'))
        await press('sources.open')

        expect(chosenOf(t)).toEqual(OLD_PRESET)
    })

    it('opens Sources holding no data sets with none, for the user to choose', async () => {
        const loaded = initializeRecipe(savedRecipe(t, OLD_PRESET, t.datesFor(1990, 1995)))
        await openSources(t, {...loaded, model: {...loaded.model, sources: _.omit(loaded.model.sources, 'dataSets')}})

        expect(chosenOf(t)).toEqual([])
        expect(applied().model.sources.dataSets).toBeUndefined()
    })
})

// As its Reference panel seeds them on first applying a reference (referenceRequirement.test.jsx).
describe('a new Change Alerts recipe whose reference records the data sets it was fitted from', () => {
    const seeded = dataSets => ({ui: {seededDataSets: dataSets}})

    it('starts Sources with those that may contribute in its calibration and monitoring years', async () => {
        const t = typeOf('CHANGE_ALERTS')
        await create(t, seeded([L8, TM, S2]))

        await setUpToSources(t.datesFor(2000, 2010))

        expect(chosenOf(t)).toEqual([TM])
        expect(applied().model.sources.dataSets).toBeUndefined()
    })

    it('starts Sources with all of them where all may', async () => {
        const t = typeOf('CHANGE_ALERTS')
        await create(t, seeded([L8, TM, S2]))

        await setUpToSources(t.datesFor(2011, 2018))

        expect(chosenOf(t)).toEqual([L8, TM, S2])
    })

    it('starts Sources with the first of their collection type that may where none of them may', async () => {
        const t = typeOf('CHANGE_ALERTS')
        await create(t, seeded([L9]))

        await setUpToSources(t.datesFor(2000, 2010))

        expect(chosenOf(t)).toEqual([L7])
    })
})

const typeOf = type => TYPES.find(t => t.type === type)

const noOverlap = (startYear, endYear) => `process.source.dataSets.noPeriodOverlap ${JSON.stringify({period: format.yearRange(startYear, endYear)})}`

const savedRecipe = (t, dataSets, dates) => {
    const {sources, ...model} = _.cloneDeep(t.defaults.defaultModel)
    return {
        id: ID, type: t.type, title: t.type, revision: 1,
        model: {
            ...model, aoi: AOI, [t.datesPath]: dates,
            sources: {...sources, dataSets: _.groupBy(dataSets, dataSet => dataSet.startsWith('SENTINEL') ? 'SENTINEL_2' : 'LANDSAT')}
        }
    }
}

const applied = () => selectFrom(store.getState(), ['process.loadedRecipes', rendered])

const appliedDataSets = () => Object.values(applied().model.sources.dataSets).flat()

const field = label => document.querySelector(`[data-label="${label}"]`)

// The data sets a field offers, by identifier: its buttons but the one marking its errors.
const dataSetButtons = t => [...(field(t.dataSets)?.querySelectorAll('button') || [])]
    .filter(button => !button.closest('[data-feedback]') && button.textContent)

const idOf = button => button.textContent.replace(/^sources\.dataSets\.|\.label$/g, '')

const chosenOf = t => dataSetButtons(t).filter(({className}) => /_highlight_/.test(className)).map(idOf)

const chosenBands = label => [...field(label).querySelectorAll('button')]
    .filter(({className}) => /_highlight_/.test(className))
    .map(({textContent}) => textContent)

const enabledOf = t => dataSetButtons(t).filter(({disabled}) => !disabled).map(idOf)

// What a field's label says of it as errors: the tooltip of the icon marking them.
const errorsOf = t => {
    const tooltip = field(t.dataSets)?.querySelector('[data-feedback="error"]')?.closest('[data-tooltip]')
    return tooltip ? JSON.parse(tooltip.dataset.tooltip) : []
}

const button = label => [...document.querySelectorAll('button')].find(button => button.textContent === label)

const press = async label => {
    expect(button(label), `no button ${label}`).toBeDefined()
    await act(async () => button(label).click())
    await settled()
}

const toggle = async (t, dataSet) => {
    const option = dataSetButtons(t).find(button => idOf(button) === dataSet)
    expect(option, `no data set ${dataSet}`).toBeDefined()
    await act(async () => option.click())
    await settled()
}

// A store change the panel renders again for, unrelated to its fields.
const rerender = async () => {
    await act(async () => actionBuilder('UNRELATED').set(['process', 'unrelated'], Date.now()).dispatch())
    await settled()
}

// The wizard led through AOI and Dates to Sources, Dates committing `dates` where given.
const setUpToSources = async dates => {
    await press('aoi.next')
    await commitDatesAndNext(dates)
}

const commitDatesAndNext = async dates => {
    fake.dates = dates
    await press('dates.next')
}

// A set-up step before Sources: open while the wizard has it as its step, committing what its panel would on Next.
const step = (id, commit = () => {}) => compose(
    ({panelWizard}) => (
        <section data-panel={id}>
            {panelWizard?.next && <button onClick={() => {
                commit()
                panelWizard.next()
            }}>{`${id}.next`}</button>}
        </section>
    ),
    withActivatable({id, policy: () => ({_: 'disallow'})}),
    withPanelWizard()
)

const AoiStep = step('aoi')

// Sources' toolbar button, for a recipe already set up.
const SourcesButton = compose(
    ({activator: {activatables: {sources}}}) => <button onClick={() => sources.activate()}>sources.open</button>,
    withActivators('sources')
)

// As created (createRecipe.jsx): a tab, a recipe of the type without a model, and the root giving it its default model.
async function create(t, {ui = {}} = {}) {
    await open(t, {id: ID, type: t.type, placeholder: t.type, ui: {unsaved: true, ...ui}})
}

// A recipe already saved is stored, and opened as navigation opens it; one just created is held only by the session.
async function open(t, recipe) {
    const created = recipe?.ui?.unsaved ? recipe : null
    fake.storage = recipeStorage({records: recipe && !created ? [recipe] : []})
    const loadedRecipes = created ? {[created.id]: created} : {}
    const initialState = {
        dimensions: {width: 1024, height: 768},
        user: {currentUser: {googleTokens: {accessToken: 'token'}}},
        process: {
            loadedRecipes,
            recipes: recipe ? [{id: recipe.id, name: recipe.id, type: recipe.type, revision: 1}] : [],
            recipeListing: {checkedAt: Date.now()},
            saveStates: {},
            folders: [],
            tabs: created ? [{id: created.id, type: created.type}] : [],
            selectedTabId: created?.id
        }
    }
    store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    if (recipe && !created) {
        openStoredRecipe(store, fake.storage, recipe.id, {ui: recipe.ui})
    }
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    Root = setUpRoot(t)
    rendered = recipe?.id
    if (recipe) {
        await render(recipe.id)
    }
}

// As created, under the type's own root, which gives it its default model and runs its set-up wizard in its toolbar.
async function createThroughRoot(t) {
    await open(t, null)
    Root = t.registration.default().components.recipe
    await act(async () => actionBuilder('CREATE_RECIPE')
        .set(['process.loadedRecipes', ID], {id: ID, type: t.type, placeholder: t.type, ui: {unsaved: true}})
        .set(['process.tabs'], [{id: ID, type: t.type}])
        .dispatch())
    await render(ID)
}

// A recipe already set up, its Sources opened from the toolbar.
async function openSources(t, recipe) {
    await open(t, recipe)
    await press('sources.open')
}

// The type's root as set-up runs it: its default model given where the recipe has none, and the wizard over AOI, Dates
// and Sources until done.
const setUpRoot = t => recipeRoot({
    defaultModel: {..._.cloneDeep(t.defaults.defaultModel), aoi: AOI},
    mapRecipeToProps: recipe => ({initialized: selectFrom(recipe, 'ui.initialized')})
})(({recipeId, initialized}) => {
    const DatesStep = React.useMemo(() => step('dates', () => fake.dates && actionBuilder('APPLY_DATES')
        .set(['process.loadedRecipes', recipeId, 'model', t.datesPath], fake.dates)
        .dispatch()), [recipeId])
    const Sources = t.panel.Sources
    return (
        <PanelWizard panels={['aoi', 'dates', 'sources']} initialized={initialized} onDone={() => setInitialized(recipeId)}>
            <AoiStep/>
            <DatesStep/>
            <Sources/>
            {initialized ? <SourcesButton/> : null}
        </PanelWizard>
    )
})

async function render(recipeId) {
    rendered = recipeId
    await act(async () => root.render(
        <Provider store={store}>
            <SourceRuntimeProvider>
                <PortalContainer/>
                <PortalContainer id='test-portal'/>
                <PortalContext id='test-portal'>
                    <EventShield>
                        <ActivationContext id='root'>
                            <Recipe id={recipeId}>
                                <TabContext id={recipeId} busyIn$={new Subject()}>
                                    <Root/>
                                </TabContext>
                            </Recipe>
                        </ActivationContext>
                    </EventShield>
                </PortalContext>
            </SourceRuntimeProvider>
        </Provider>
    ))
    await settled()
}

async function settled() {
    for (let i = 0; i < 8; i++) {
        await act(async () => {})
    }
}
