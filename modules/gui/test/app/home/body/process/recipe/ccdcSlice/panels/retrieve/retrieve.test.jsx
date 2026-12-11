import {describe, expect, it} from 'vitest'

import {buildRecipeDependencyGraph} from '#sepal/recipe/source/dependencyGraph'
import {sliceOutputBands} from '#sepal/recipe/type/ccdcSlice'
import {retrieveTask} from '~/app/home/body/process/recipe/ccdcSlice/ccdcSliceRecipe'
import {retrievableBands, sliceRequest} from '~/app/home/body/process/recipe/ccdcSlice/sliceEvidence'
import {readRecipeOutput} from '~/app/home/body/process/recipe/outputs/recipeOutput'
import {retrieveDecision} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'

// What the Retrieve panel of CCDC Slice lets through. Its selection is structured - base bands, measures and segment
// bands - and every combination it asks for is checked against the slice's read of its own output: one the output
// does not hold is refused and named, never dropped from the export. The read and the decision are real; how a saved
// selection reconciles with the answer, and what Apply submits, is covered through the panel in
// masking/panels/retrieve/retrieveBandChoice.test.jsx.

describe('a selection the slice produces', () => {
    it('can be applied', () => {
        expect(decisionOf(describedRead(), {baseBands: ['ndvi'], bandTypes: ['value']}).status).toBe('RETRIEVABLE')
    })
})

describe('a selection asking for a combination the slice does not produce', () => {
    it('names it, and is refused', () => {
        expect(decisionOf(describedRead(), {baseBands: ['ndvi', 'nbr'], bandTypes: ['value'], segmentBands: []}))
            .toMatchObject({status: 'BLOCKED', missingBandNames: ['nbr']})
    })

    // Both options are offered, as nbr and as ndvi's rmse; only their combination is not. Dropping either would
    // export something else.
    it('is named although each option is offered', () => {
        const read = outputRead(['ndvi', 'ndvi_rmse', 'nbr', 'tStart'])
        const offered = retrievableBands(read.output.bands.map(({name}) => name))

        expect(offered.baseBands.map(({name}) => name)).toEqual(expect.arrayContaining(['ndvi', 'nbr']))
        expect(offered.measures).toContain('rmse')
        expect(decisionOf(read, {baseBands: ['ndvi', 'nbr'], bandTypes: ['value', 'rmse']}).missingBandNames).toEqual(['nbr_rmse'])
    })
})

describe('a selection naming a measure the slice vocabulary does not know', () => {
    it('is refused rather than read as another measure', () => {
        expect(decisionOf(describedRead(), {baseBands: ['ndvi'], bandTypes: ['value', 'coefs'], segmentBands: []}))
            .toMatchObject({status: 'BLOCKED', missingBandNames: ['coefs']})
    })
})

describe('an open panel whose source became unreachable', () => {
    it('cannot be applied', () => {
        expect(decisionOf(unavailableRead(), {baseBands: ['ndvi'], bandTypes: ['value']}).status).toBe('BLOCKED')
    })
})

const SLICE = {
    id: 'slice-1',
    type: 'CCDC_SLICE',
    folderId: null,
    model: {
        source: {type: 'RECIPE_REF', id: 'ccdc-1'},
        date: {dateType: 'SINGLE', date: '2020-06-01'},
        options: {gapStrategy: 'MASK', harmonics: 3}
    },
    ui: {}
}

const SOURCE_BANDS = ['ndvi_coefs', 'ndvi_rmse', 'tStart']

// The slice's read once its acquisition holds a description: what its own derivation makes of the source's bands.
const describedRead = () => outputRead(sliceOutputBands(SOURCE_BANDS, SLICE.model))

const outputRead = names => readOf({
    status: 'READY',
    description: {
        executionReference: {type: 'RECIPE_REF', id: SLICE.id},
        output: {
            kind: 'IMAGE',
            bands: names.map(name => ({name, dataType: {arrayDimensions: 0}}))
        },
        evidence: []
    },
    diagnostics: [],
    error: null,
    dependencyValidity: {status: 'VALID', diagnostics: []},
    readiness: {status: 'READY', findings: [], needs: {records: [], observations: []}}
})

const unavailableRead = () => readOf({
    status: 'UNAVAILABLE',
    description: null,
    diagnostics: [],
    error: new Error('Earth Engine is unreachable'),
    dependencyValidity: {status: 'VALID', diagnostics: []}
})

const readOf = terminal => {
    const graph = buildRecipeDependencyGraph({rootRecipe: SLICE, recipesById: new Map([[SLICE.id, SLICE]])})
    return {
        recipe: SLICE,
        output: readRecipeOutput({recipe: SLICE, product: {name: 'IMAGE_OUTPUT'}, graph, heldFor: () => terminal}),
        pending: false
    }
}

const decisionOf = ({output, pending}, selection) => {
    const retrieveOptions = {segmentBands: [], destination: 'GEE', ...selection}
    const {names, unrecognized} = sliceRequest({output, retrieveOptions})
    return retrieveDecision({output, pending, names, unrecognized, destination: 'GEE', task: retrieveTask})
}
