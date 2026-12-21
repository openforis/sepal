import {describe, expect, it} from 'vitest'

import {CCDC_SEGMENTS} from '#sepal/recipe/capability/ccdcSegments'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Whether a selection's requirement can be answered from its evidence owner: which selection the owner's observation
// answers, and which asset must authorize it. Change Alerts' composed tests cover the rest through its declaration.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))

const {CHECKED, readSourceRequirements, SUPPORTED, UNAVAILABLE, UNCHECKED} = await import('~/app/home/body/process/recipe/requirements/sourceRequirements')
const {declaredSelections, OBSERVED} = await import('~/app/home/body/process/recipe/sources/sourceEvidence')
const {earthEngineGeneration} = await import('~/app/home/body/process/sourceRuntime/credentialId')

describe('a requirement of a selected source', () => {
    it('is not answered by an observation of another source the recipe selects', () => {
        const [primary, mask] = read([requirementOn('PRIMARY_IMAGE'), requirementOn('MASK_IMAGE')])

        expect(primary).toMatchObject({acquisition: CHECKED, verdict: {status: SUPPORTED}})
        expect(mask.acquisition).toBe(UNCHECKED)
    })

    it('is authorized by the asset that establishes it, whatever another asset the recipe reads is doing', () => {
        const declarations = [requirementOn('PRIMARY_IMAGE')]

        const [established] = read(declarations, {[SEGMENTS]: current(), [MASK]: failing()})
        const [notEstablished] = read(declarations, {[SEGMENTS]: failing(), [MASK]: current()})

        expect(established.verdict.status).toBe(SUPPORTED)
        expect(notEstablished).toMatchObject({acquisition: UNAVAILABLE, assetId: SEGMENTS})
    })
})

// The catalog a type is looked up in is the reader's: two may declare different requirements for one type.
describe('a recipe read through two catalogs', () => {
    it('is read by the declarations of the catalog it is read through, whichever read it before', () => {
        const recipe = {id: 'design-1', type: 'DESIGN', model: {}}
        const firstType = {sourceRequirements: [configurationRequirement('FIRST')]}
        const secondType = {sourceRequirements: [configurationRequirement('SECOND')]}
        const first = () => firstType
        const second = () => secondType
        const readThrough = recipeTypeOf => readSourceRequirements({state: {}, recipe, recipeTypeOf}).map(({declaration}) => declaration.id)

        expect(readThrough(first)).toEqual(['FIRST'])
        expect(readThrough(second)).toEqual(['SECOND'])
        expect(readThrough(first)).toEqual(['FIRST'])
    })
})

// A requirement over the recipe's own configuration, which no recipe meets.
const configurationRequirement = id => ({
    id,
    section: {id: 'configuration', label: 'configuration'},
    requirement: {id, evaluate: () => ({status: 'UNSUPPORTED', diagnostic: {code: 'UNMET'}})},
    localFacts: () => ({}),
    operations: []
})

const SEGMENTS = 'users/x/segments'
const MASK = 'users/x/mask'
const NOW = 1000000

// A capability that is established by the selected asset itself, and an evaluation that accepts what was observed.
const requirementOn = role => ({
    role,
    section: {id: role, label: role},
    requirement: {
        capability: {capability: CCDC_SEGMENTS, evidenceAsset: ({assetId}) => assetId, factsOf: observed => observed.segments},
        evaluate: facts => facts ? {status: SUPPORTED} : {status: 'NEEDS_EVIDENCE'}
    }
})

const current = () => ({version: 'v1', checkedAt: NOW, changedAt: null, failure: null, checking: null, expired: false, stale: null})
const failing = () => ({...current(), failure: {kind: 'TRANSIENT', code: 'UNAVAILABLE', at: NOW}})

// A Masking, read by the given declarations, whose evidence owner observes the image it masks, and has published that
// observation.
const read = (declarations, assets = {[SEGMENTS]: current(), [MASK]: current()}) => {
    const credentials = {}
    const recipe = {
        id: 'masking-1',
        type: 'MASKING',
        model: {imageToMask: {type: 'ASSET', id: SEGMENTS}, imageMask: {type: 'ASSET', id: MASK}},
        ui: {sourceEvidence: {sourceKey: `ASSET:${SEGMENTS}`, status: OBSERVED, segments: {}, observationId: 'o1'}}
    }
    const state = {
        user: {currentUser: {googleTokens: credentials}},
        process: {loadedRecipes: {[recipe.id]: recipe}, recipes: [], tabs: [], saveStates: {}}
    }
    state.process.assetEvidence = {generation: earthEngineGeneration(state), assets}
    const owner = {
        observationId: 'o1',
        basis: {
            key: `ASSET:${SEGMENTS}`,
            selections: declaredSelections(recipe),
            earthEngineGeneration: earthEngineGeneration(state),
            refreshed: 0,
            dependencies: []
        },
        observes: true,
        records: 'COMPLETE'
    }
    return readSourceRequirements({state, recipe, evidenceOwnerOf: () => owner, now: NOW, recipeTypeOf: () => ({sourceRequirements: declarations})})
}
