import {describe, expect, it} from 'vitest'

import {excludedDataSets, NO_PERIOD_OVERLAP} from '#sepal/recipe/dataSetAvailability'
import {configurationFindings, IMAGE_OUTPUT} from '#sepal/recipe/output/readiness'
import ccdc, {dataSetPeriod as ccdcPeriod} from '#sepal/recipe/type/ccdc'
import landTrendr, {dataSetPeriod as landTrendrPeriod} from '#sepal/recipe/type/landTrendr'
import mosaic, {dataSetPeriod as mosaicPeriod} from '#sepal/recipe/type/opticalMosaic'
import phenology, {dataSetPeriod as phenologyPeriod} from '#sepal/recipe/type/phenology'
import pyeo, {dataSetPeriod as pyeoPeriod} from '#sepal/recipe/type/pyeoAlerts'
import timeSeries, {dataSetPeriod as timeSeriesPeriod} from '#sepal/recipe/type/timeSeries'

const L9 = 'LANDSAT_9'
const TM = 'LANDSAT_TM'
const corrections = ['SR']
const dates = (from, to) => ({startDate: `${from}-01-01`, endDate: `${to + 1}-01-01`})
const mosaicDates = (from, to) => ({seasonStart: `${from}-01-01`, seasonEnd: `${to + 1}-01-01`})
const landTrendrDates = (from, to) => ({startYear: from, endYear: to})
const phenologyDates = (from, to) => ({fromYear: from, toYear: to})
const pyeoDates = (from, to) => ({
    baselineStart: `${from - 1}-01-01`, baselineEnd: `${from}-01-01`,
    monitoringStart: `${from}-01-01`, monitoringEnd: `${to + 1}-01-01`, derived: true
})

describe.each([
    [mosaic, mosaicPeriod, mosaicDates],
    [timeSeries, timeSeriesPeriod, dates],
    [ccdc, ccdcPeriod, dates],
    [phenology, phenologyPeriod, phenologyDates],
    [landTrendr, landTrendrPeriod, landTrendrDates],
    [pyeo, pyeoPeriod, pyeoDates]
].map(([definition, period, dateRange]) => [definition.type, definition, period, dateRange]))('%s dataset periods', (_name, definition, periodOf, dateRange) => {
    it('holds the image only while none of the chosen datasets may contribute', () => {
        const recipe = recipeWith(definition, dateRange(1985, 1995), corrections, [L9])
        const finding = {code: NO_PERIOD_OVERLAP, path: ['model', 'sources', 'dataSets']}
        const repaired = recipeWith(definition, dateRange(1985, 1995), corrections, [L9, TM])
        const context = {recordsOf: () => []}

        expect(configurationFindings(definition, recipe, IMAGE_OUTPUT, context)).toContainEqual(expect.objectContaining(finding))
        expect(configurationFindings(definition, repaired, IMAGE_OUTPUT, context)).not.toContainEqual(expect.objectContaining(finding))
    })

    it('offers Landsat 4-5 for 2012 under surface reflectance alone', () => {
        const excluded = processing => {
            const recipe = recipeWith(definition, dateRange(2012, 2012), processing, [])
            return excludedDataSets([TM], periodOf(recipe.model))
        }

        expect(excluded(['SR'])).toEqual([])
        expect(excluded([])).toEqual([TM])
    })
})

const recipeWith = (definition, dates, corrections, dataSets) => ({
    type: definition.type,
    model: {
        dates,
        options: {corrections},
        compositeOptions: {corrections},
        sources: {dataSets: {LANDSAT: dataSets}},
        sceneSelectionOptions: {type: 'ALL'}
    }
})
