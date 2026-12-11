import {describe, expect, it} from 'vitest'

import {buildRecipeDependencyGraph} from '#sepal/recipe/source/dependencyGraph'
import {ccdcMeasures, ccdcOutputBands, ccdcPhysicalBands} from '#sepal/recipe/type/ccdc'
import ccdcType from '~/app/home/body/process/recipe/ccdc/ccdc'
import {getAllVisualizations, submitRetrieveTask} from '~/app/home/body/process/recipe/ccdc/ccdcRecipe'
import {ccdcMeasureSelection} from '~/app/home/body/process/recipe/ccdc/retrieveSelection'
import {readRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {submitRetrieve} from '~/app/home/body/process/recipe/retrieve/recipeTaskSubmitter'
import {retrieveDecision} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'
import {registerPanelRecipeTypes} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {useRetrieveDelivery} from '../retrieve/retrieveDelivery.test.fixtures'

// Retrieving CCDC: a selection of measures, checked against CCDC's described output by the bands CCDC's own rule
// exports for it - the measures chosen and the configured breakpoint bands, each with every band it produces - and
// submitted to CCDC's own export as the measures chosen, with every template CCDC offers attached for that export to
// keep by the bands it derives. The declaration, the common read, the decision and CCDC's submitter are the real
// ones; the terminal the panel's acquisition would retain is built from the catalogue the declaration describes.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
registerPanelRecipeTypes(() => [ccdcType()])
const delivery = useRetrieveDelivery()

describe('the measures CCDC offers for retrieval', () => {
    it('are those its described output holds', () => {
        const {output} = readOf(ccdcBreakingOn(['ndvi']))

        expect(ccdcMeasureSelection.choices(output)).toEqual(ccdcMeasures({model: ccdcBreakingOn(['ndvi']).model}))
    })
})

describe('retrieving a measure CCDC does not break on', () => {
    const ccdc = ccdcBreakingOn(['ndvi'])

    it('exports the breakpoint measure beside it, as CCDC fits them', () => {
        const {names} = request(ccdc, ['red'])

        expect(names).toEqual(expect.arrayContaining(['red_coefs', 'ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude', 'tStart']))
    })

    it('asks CCDC for the measures chosen, in the order it offers them, not the bands it exports', () => {
        retrieve(ccdc, ['swir1', 'red'])

        expect(delivery.tasks.map(({operation, params}) => [operation, params.image.bands])).toEqual([['ccdc.GEE', ['red', 'swir1']]])
    })

    // The export keeps a template by the bands it derives - `red`, `red_intercept`, `red_phase_1` - which no filter
    // over the stored `red_coefs` could decide, so every template CCDC offers travels with it.
    it('attaches every template CCDC offers, for its export to keep by the bands it derives', () => {
        retrieve(ccdc, ['red'])

        expect(delivery.tasks[0].params.image.visualizations).toEqual(getAllVisualizations(ccdc))
    })
})

describe('a breakpoint band the collection no longer carries', () => {
    // Thermal is carried by Landsat and not by Sentinel-2.
    const ccdc = ccdcBreakingOn(['thermal'], {SENTINEL_2: ['SENTINEL_2']})

    it('is named as unavailable, though it was never chosen', () => {
        const {output} = readOf(ccdc)
        const {names} = request(ccdc, ['red'])
        const decision = retrieveDecision({recipe: ccdc, output, pending: false, names, destination: 'GEE'})

        expect(ccdcMeasureSelection.unavailable(decision.missingBandNames)).toEqual(['thermal'])
    })

    it('blocks retrieval of the measures that are available', () => {
        retrieve(ccdc, ['red'])

        expect(delivery.tasks).toEqual([])
    })
})

const ccdcBreakingOn = (breakpointBands, dataSets = {LANDSAT: ['LANDSAT_8']}) => ({
    id: 'ccdc-1',
    type: 'CCDC',
    title: 'Segments',
    model: {
        dates: {startDate: '2000-01-01', endDate: '2020-01-01'},
        sources: {dataSets, breakpointBands},
        options: {corrections: ['SR']},
        ccdcOptions: {dateFormat: 1}
    }
})

// CCDC's read once its catalogue is observed: the bands its declaration says its fittable measures produce.
const readOf = ccdc => {
    const terminal = {
        status: 'READY',
        description: {
            executionReference: {type: 'RECIPE_REF', id: ccdc.id},
            output: {kind: 'IMAGE', bands: ccdcPhysicalBands(ccdcOutputBands(ccdcMeasures({model: ccdc.model})))},
            evidence: []
        },
        diagnostics: [],
        error: null,
        dependencyValidity: {status: 'VALID', diagnostics: []},
        readiness: {status: 'READY', findings: [], needs: {records: [], observations: []}}
    }
    const graph = buildRecipeDependencyGraph({rootRecipe: ccdc, recipesById: new Map([[ccdc.id, ccdc]])})
    return {
        recipe: ccdc,
        output: readRecipeOutput({recipe: ccdc, product: {name: 'IMAGE_OUTPUT'}, graph, heldFor: () => terminal}),
        pending: false
    }
}

const options = measures => ({destination: 'GEE', assetId: 'users/x/segments', scale: 30, bands: measures})

const request = (ccdc, measures) =>
    ccdcMeasureSelection.request({recipe: ccdc, output: readOf(ccdc).output, retrieveOptions: options(measures)})

const retrieve = (ccdc, measures) =>
    submitRetrieve({read: () => readOf(ccdc), requestOf: () => request(ccdc, measures), submitTask: submitRetrieveTask})
