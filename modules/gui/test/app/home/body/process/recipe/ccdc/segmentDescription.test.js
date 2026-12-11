import {describe, expect, it} from 'vitest'

import {stubMessages} from '~test/stubMessages.test.fixtures'

// What a CCDC recipe says about the segments image it produces, over the real band vocabulary of `~/sources`: which
// bands exist is its concern; what is asserted here is what CCDC promises on top of it, and that a Classification arrives
// as a record rather than being read from CCDC's own model.

stubMessages(key => [key].flat().join('.'))

const {getAllVisualizations} = await import('~/app/home/body/process/recipe/ccdc/ccdcRecipe')
const {describeSegments, describeSegments$, FITTED_MEASURES} = await import('~/app/home/body/process/recipe/ccdc/segmentDescription')

const ccdc = ({dataSets = {LANDSAT: ['LANDSAT_8']}, dateFormat = 1} = {}) => ({
    id: 'ccdc-1',
    type: 'CCDC',
    model: {
        dates: {startDate: '2015-01-01', endDate: '2021-01-01'},
        sources: {dataSets},
        options: {corrections: []},
        ccdcOptions: {dateFormat}
    }
})

const baseBandNames = description => description.baseBands.map(({name}) => name)

describe('the segments image a CCDC recipe describes', () => {
    it('carries one coefficient array, one rmse and one magnitude per fitted band, then the timing bands', () => {
        const {bands, baseBands} = describeSegments(ccdc())

        expect(baseBands.map(({name}) => name)).toContain('ndvi')
        expect(bands).toEqual([
            ...baseBands.flatMap(({name}) => [`${name}_coefs`, `${name}_rmse`, `${name}_magnitude`]),
            'tStart', 'tEnd', 'tBreak', 'numObs', 'changeProb'
        ])
    })

    // Every fitted band carries the same measures: what the coefficient array stands for, plus rmse and
    // magnitude. Advertising a measure the image will not carry would be a promise it cannot keep.
    it('advertises exactly the measures the image will carry', () => {
        const {baseBands} = describeSegments(ccdc())

        expect(baseBands.every(({measures}) => measures === FITTED_MEASURES)).toBe(true)
        expect(FITTED_MEASURES).toEqual([
            'value', 'intercept', 'slope',
            'phase_1', 'amplitude_1', 'phase_2', 'amplitude_2', 'phase_3', 'amplitude_3',
            'rmse', 'magnitude'
        ])
    })

    it('says how its dates are represented and what period it fitted', () => {
        expect(describeSegments(ccdc({dateFormat: 0}))).toEqual(expect.objectContaining({
            dateFormat: 0,
            startDate: '2015-01-01',
            endDate: '2021-01-01'
        }))
    })

    it('carries the presentation templates its recipe has', () => {
        const recipe = ccdc({dataSets: {SENTINEL_1: ['SENTINEL_1']}})

        expect(getAllVisualizations(recipe)).not.toEqual([])
        expect(describeSegments(recipe).visualizations).toEqual(getAllVisualizations(recipe))
    })

    it('follows the data set it fits', () => {
        const names = baseBandNames(describeSegments(ccdc({dataSets: {SENTINEL_1: ['SENTINEL_1']}})))

        expect(names).toEqual(expect.arrayContaining(['VV', 'VH']))
        expect(names).not.toContain('ndvi')
    })
})

// The Classification a CCDC recipe classifies by is one of its declared dependencies. It arrives resolved,
// as a record; nothing here reads it off CCDC's model or loads it.
describe('a CCDC recipe that classifies by another recipe', () => {
    const classification = {
        id: 'classification-1',
        type: 'CLASSIFICATION',
        model: {classifier: {type: 'RANDOM_FOREST'}, legend: {entries: [{value: 1}]}}
    }

    it('fits the classification bands as well', () => {
        expect(baseBandNames(describeSegments(ccdc(), {classification})))
            .toEqual(expect.arrayContaining([...baseBandNames(describeSegments(ccdc())), 'regression']))
    })

    it('fits only its own bands when the classification is not supplied', () => {
        expect(baseBandNames(describeSegments(ccdc()))).not.toContain('regression')
    })
})

// The provider a reader of segments dispatches to. CCDC finds the Classification it fits through the edge
// it declares, so nothing outside reads its model to locate it.
describe('the provider CCDC registers', () => {
    const classification = {
        id: 'classification-1',
        type: 'CLASSIFICATION',
        model: {classifier: {type: 'RANDOM_FOREST'}, legend: {entries: [{value: 1}]}}
    }
    const graph = {
        edges: [
            {sourceRecipeId: 'ccdc-1', role: 'CLASSIFICATION_SOURCE', reference: {type: 'RECIPE_REF', id: 'classification-1'}},
            {sourceRecipeId: 'ccdc-1', role: 'SOURCE_IMAGERY', reference: {type: 'ASSET', id: 'users/x/imagery'}}
        ]
    }
    const describe$ = ({edges}) => {
        let described
        describeSegments$({
            recipe: ccdc(),
            graph: {edges},
            recipesById: new Map([['classification-1', classification]])
        }).subscribe(result => described = result)
        return described
    }

    it('fits the classification the recipe declares an edge to', () => {
        expect(baseBandNames(describe$(graph))).toContain('regression')
    })

    it('fits only its own bands when it declares no classification', () => {
        expect(baseBandNames(describe$({edges: [graph.edges[1]]}))).not.toContain('regression')
    })

    it('ignores an edge of another role', () => {
        const imageryOnly = {edges: [{...graph.edges[0], role: 'SOURCE_IMAGERY'}]}

        expect(baseBandNames(describe$(imageryOnly))).not.toContain('regression')
    })
})
