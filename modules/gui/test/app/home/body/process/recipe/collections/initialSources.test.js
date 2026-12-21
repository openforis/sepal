import {describe, expect, it} from 'vitest'

import {assetProcessing} from '#sepal/recipe/changeAlerts/processing'
import * as ccdc from '~/app/home/body/process/recipe/ccdc/ccdcRecipe'
import * as changeAlerts from '~/app/home/body/process/recipe/changeAlerts/changeAlertsRecipe'
import {initialSectionModel} from '~/app/home/body/process/recipe/collections/initialSources'
import * as landTrendr from '~/app/home/body/process/recipe/landTrendr/landTrendrRecipe'
import * as opticalMosaic from '~/app/home/body/process/recipe/opticalMosaic/opticalMosaicRecipe'
import * as phenology from '~/app/home/body/process/recipe/phenology/phenologyRecipe'
import {sourceKeyOf} from '~/app/home/body/process/recipe/sources/sourceEvidence'
import * as timeSeries from '~/app/home/body/process/recipe/timeSeries/timeSeriesRecipe'
import {toDataSetIds} from '~/sources'

const L9 = 'LANDSAT_9'
const L8 = 'LANDSAT_8'
const L7 = 'LANDSAT_7'
const TM = 'LANDSAT_TM'
const S2 = 'SENTINEL_2'
const landsat = [L9, L8, L7, TM]
const dates = (from, to) => ({startDate: `${from}-01-01`, endDate: `${to + 1}-01-01`})
const years = (from, to) => ({startYear: from, endYear: to})
const alertDates = (from, to) => ({
    monitoringEnd: `${to}-07-01`, monitoringDuration: 6, monitoringDurationUnit: 'months',
    calibrationDuration: to - from, calibrationDurationUnit: 'years'
})

const types = [
    ['Optical Mosaic', opticalMosaic, (from, to) => ({seasonStart: `${from}-01-01`, seasonEnd: `${to + 1}-01-01`}), [L9, L8]],
    ['Time Series', timeSeries, dates, landsat],
    ['CCDC', ccdc, dates, landsat],
    ['Phenology', phenology, (from, to) => ({fromYear: from, toYear: to}), [L8]],
    ['LandTrendr', landTrendr, years, landsat],
    ['Change Alerts', changeAlerts, alertDates, [...landsat, S2], 'date']
]

describe.each(types)('%s source proposal', (_name, definition, dateRange, preferred, datePath = 'dates') => {
    it('proposes its preferred datasets for its initial dates', () => {
        const recipe = {model: definition.defaultModel}

        expect(proposed(recipe, definition)).toEqual(preferred)
    })

    it('proposes the datasets that can contribute to the dates already applied', () => {
        const recipe = {model: {...definition.defaultModel, [datePath]: dateRange(1990, 1995)}}

        expect(proposed(recipe, definition)).toEqual([TM])
    })

    it('starts with no datasets where none can contribute', () => {
        const recipe = {model: {...definition.defaultModel, [datePath]: dateRange(1975, 1980)}}

        expect(proposed(recipe, definition)).toEqual([])
    })
})

it('keeps an applied selection and the absence of one in an initialized recipe', () => {
    const model = {...ccdc.defaultModel, sources: {}}
    const initialized = {model, ui: {initialized: true}}

    expect(initialSectionModel(initialized, 'sources', model.sources, ccdc.initialSources)).toBe(model.sources)
    for (const dataSets of [{}, {LANDSAT: [L9]}]) {
        const sources = {dataSets}
        const recipe = {model: {...model, sources}}

        expect(initialSectionModel(recipe, 'sources', sources, ccdc.initialSources)).toBe(sources)
    }
})

it('only proposes a selection for Sources when the recipe type declares one', () => {
    const recipe = {model: ccdc.defaultModel}

    expect(initialSectionModel(recipe, 'dates', recipe.model.dates, ccdc.initialSources)).toBe(recipe.model.dates)
    expect(initialSectionModel(recipe, 'sources', recipe.model.sources)).toBe(recipe.model.sources)
})

it.each([
    [phenology, {fromYear: 2005, toYear: 2006}, [L7]],
    [ccdc, {startDate: '2012-06-01', endDate: '2013-03-18'}, [L7]]
])('uses an available optical fallback for the requested period', (definition, dates, expected) => {
    const recipe = {model: {...definition.defaultModel, dates}}

    expect(proposed(recipe, definition)).toEqual(expected)
})

it.each([
    [[L8, TM, S2], alertDates(2000, 2010), [TM]],
    [[L8, TM, S2], alertDates(2011, 2018), [L8, TM, S2]],
    [[L9], alertDates(2000, 2010), [L7]],
    [[TM, L8], {monitoringEnd: '2013-02-01', monitoringDuration: 2, monitoringDurationUnit: 'months', calibrationDuration: 3, calibrationDurationUnit: 'months'}, [L7]]
])('filters Change Alerts reference preferences against its calibration and monitoring dates', (seededDataSets, date, expected) => {
    const recipe = {model: {...changeAlerts.defaultModel, date}, ui: {seededDataSets}}

    expect(proposed(recipe, changeAlerts)).toEqual(expected)
})

it.each([
    ['records surface reflectance', true, [L7, TM]],
    ['records top of atmosphere', false, [L7]],
    ['is still being read', undefined, [L7, TM]]
])('proposes Change Alerts datasets when the reference %s', (_label, surfaceReflectance, expected) => {
    const reference = {type: 'ASSET', id: 'users/x/segments'}
    const sourceEvidence = surfaceReflectance === undefined ? undefined : {
        status: 'OBSERVED', sourceKey: sourceKeyOf(reference), processing: assetProcessing({dateFormat: 1, surfaceReflectance})
    }
    const model = {
        ...changeAlerts.defaultModel,
        reference,
        date: {...changeAlerts.defaultModel.date, monitoringEnd: '2012-05-01'},
        options: {...changeAlerts.defaultModel.options, corrections: surfaceReflectance ? [] : ['SR']}
    }

    expect(proposed({type: 'CHANGE_ALERTS', model, ui: {sourceEvidence}}, changeAlerts)).toEqual(expected)
})

const proposed = (recipe, {initialSources}) => toDataSetIds(initialSectionModel(recipe, 'sources', recipe.model.sources, initialSources).dataSets)
