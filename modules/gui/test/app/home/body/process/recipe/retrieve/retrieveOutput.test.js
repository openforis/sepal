import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest'

// Retrieve over the real shared declarations: the session's records, the shared graph, the common read, the decision
// and the generic submitter. What is exported is what the description says, with the policies it declares, and never
// over dependencies not known to be sound. Tests supply the delivery and title formatting seams, and the terminal
// a Retrieve panel's acquisition would retain where a scenario needs one.

const submitted = []
const submitExport = task => submitted.push(task)

const {readImageOutput} = await import('#sepal/recipe/output/readImageOutput')
const {recipeType} = await import('#sepal/recipe/recipeTypeRegistry')
const {SUPPORTED, unsupported} = await import('#sepal/recipe/requirement/verdict')
const {buildMapDependencyGraph} = await import('~/app/home/body/process/recipe/outputs/mapDependencyGraph')
const {remappingInputRequirements, remappingRequirements} = await import('~/app/home/body/process/recipe/remapping/remappingRequirements')
const {retrieveTask: remappingTask} = await import('~/app/home/body/process/recipe/remapping/remappingRecipe')
const {addRecipeType} = await import('~/app/home/body/process/recipeTypeRegistry')
const {DEFAULT_DEPENDENCY_EVIDENCE_POLICY, OBSERVED} = await import('~/app/home/body/process/sourceRuntime/calculationEvidence')
const {readRetrieveOutput, retrieveDecision} = await import('~/app/home/body/process/recipe/retrieve/retrieveOutput')
const {submitRetrieve} = await import('~/app/home/body/process/recipe/retrieve/recipeTaskSubmitter')

// Storage listed just now: a Retrieve is authorized by it (recipeListing.js).
const CURRENT_LISTING = {checkedAt: Date.now()}
const {canPreview} = await import('~/app/home/body/process/recipe/outputs/recipeOutput')

// Registered in the GUI without a Retrieve panel of its own, so nothing here names a task.
afterAll(addRecipeType({id: 'RADAR_MOSAIC', imageSource: true, getPreSetVisualizations: () => []}))

beforeEach(() => {
    submitted.length = 0
})

describe('a described recipe', () => {
    it('exports the bands selected, in its order, with the policies it declares', () => {
        retrieve(read([RADAR]), {destination: 'GEE', bands: ['orbit', 'VV']})

        expect(submitted.map(({params: {image}}) => [image.bands, image.pyramidingPolicy])).toEqual([[
            {selection: ['VV', 'orbit']},
            {VV: 'mean', orbit: 'mode'}
        ]])
    })

    it('names a saved band it does not provide, and exports nothing', () => {
        expect(retrieve(read([RADAR]), {destination: 'GEE', bands: ['VV', 'VV_med']})).toMatchObject({
            status: 'REFUSED', decision: {reason: 'MISSING_SELECTION', missingBandNames: ['VV_med']}
        })

        expect(submitted).toEqual([])
    })

    it('exports every band it describes for "all bands"', () => {
        retrieve(read([RADAR]), {destination: 'GEE', useAllBands: true})

        expect(submitted[0].params.image.bands.selection).toEqual(['VV', 'VH', 'ratio_VV_VH', 'orbit', 'dayOfYear', 'daysFromTarget'])
    })

    it.each([
        ['an unsupported string', 'UNKNOWN'],
        ['an inherited property name', 'toString'],
        ['an absent value', undefined],
        ['an array containing GEE', ['GEE']]
    ])('refuses to dispatch when the destination is %s', (_case, destination) => {
        expect(retrieve(read([RADAR]), {destination, bands: ['VV']})).toMatchObject({
            status: 'REFUSED', decision: {reason: 'INCOMPATIBLE_DESTINATION'}
        })
        expect(submitted).toEqual([])
    })
})

it('refuses an output whose evidence expires at submission without a translation provider', () => {
    const observedAt = 0
    const expiresAt = observedAt + DEFAULT_DEPENDENCY_EVIDENCE_POLICY.maxAgeMs
    const recipe = {...RADAR, ui: {dependencyEvidence: {frame: {status: OBSERVED, observedAt, evidence: {digest: 'frame'}}}}}
    const section = {id: 'frame', label: 'Published frame evidence'}
    const definition = {sourceRequirements: [{
        id: 'observedFrame', section, operations: ['IMAGE_OUTPUT'],
        localFacts: (_recipe, dependencyEvidence) => dependencyEvidence('frame'),
        requirement: {evaluate: ({evidence}) => evidence ? {status: SUPPORTED} : unsupported({code: 'FRAME_UNCONFIRMED'})}
    }]}
    const options = {
        state: {process: {loadedRecipes: {[recipe.id]: recipe}, recipeListing: {checkedAt: expiresAt - 1}}},
        recipeId: recipe.id,
        heldFor: () => null,
        recipeTypeOf: () => definition
    }
    const destination = 'GEE'
    const bands = ['VV']

    const fresh = readRetrieveOutput({...options, now: expiresAt - 1})
    expect(retrieveDecision({...fresh, destination, names: bands}).status).toBe('RETRIEVABLE')

    const expired = readRetrieveOutput({...options, now: expiresAt})
    expect(expired.output).toMatchObject({
        status: 'UNAVAILABLE', diagnostics: [{code: 'CONFIGURATION_UNMET', section: section.label}]
    })
    const now = vi.fn(() => expiresAt)
    const submitRead = at => readRetrieveOutput({...options, now: at})
    const formatTitle = vi.fn(({name}) => name)
    expect(submitRetrieve({read: submitRead, retrieveOptions: {destination, bands}, now, formatTitle, submitExport}))
        .toMatchObject({status: 'REFUSED', decision: {reason: 'UNRESOLVED_OUTPUT'}})
    expect(now).toHaveBeenCalledTimes(1)
    expect(formatTitle).not.toHaveBeenCalled()
    expect(submitted).toEqual([])
})

// The session has not loaded the recipe the area of interest is taken from, so whether its dependencies are sound is
// what the panel's acquisition completes.
describe('a described recipe over a dependency the session has not loaded', () => {
    it('is still being resolved until its dependencies are completed', () => {
        const {recipe, output, pending} = read([OVER_UNLOADED_AOI])

        expect(retrieveDecision({recipe, output, pending, names: ['VV'], destination: 'GEE'}).status)
            .toBe('RESOLVING')
    })

    // What the acquisition retains: the description it completed, and whether the dependencies were found sound.
    const described = dependencyValidity => ({
        status: 'READY',
        description: read([OVER_UNLOADED_AOI]).output.description,
        diagnostics: [],
        error: null,
        dependencyValidity
    })

    it.each([
        ['found unsound', described({status: 'INVALID', diagnostics: [{code: 'MISSING_SOURCE'}]})],
        ['not completed', {status: 'UNAVAILABLE', error: new Error('Unreachable'), dependencyValidity: null}]
    ])('exports nothing once they are %s', (_case, terminal) => {
        retrieve(read([OVER_UNLOADED_AOI], terminal), {destination: 'GEE', bands: ['VV']})

        expect(submitted).toEqual([])
    })

    it('exports once they are known to be sound', () => {
        retrieve(read([OVER_UNLOADED_AOI], described({status: 'VALID', diagnostics: []})), {destination: 'GEE', bands: ['VV']})

        expect(submitted).toHaveLength(1)
    })
})

// A Sampling Design's samples are exported by its own tasks. Read as an image it has none, which no evidence changes:
// nothing is previewed or retrieved, over it or over a recipe that reads it.
describe('a recipe producing no image', () => {
    const DESIGN = {id: 'design-1', type: 'SAMPLING_DESIGN', model: {aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [0, 0]]}}}
    const MASKED = {id: 'masking-1', type: 'MASKING', model: {imageToMask: {type: 'RECIPE_REF', id: DESIGN.id}}}

    it('is read as having no image output, and is neither previewed nor retrieved', () => {
        const answer = read([DESIGN])

        expect(retrieve(answer, {destination: 'GEE', bands: ['class']})).toMatchObject({
            status: 'REFUSED', decision: {reason: 'UNRESOLVED_OUTPUT'}
        })

        expect(answer.output).toMatchObject({
            status: 'INVALID',
            diagnostics: [{code: 'NON_IMAGE_OUTPUT', path: [], recipePath: [DESIGN.id]}]
        })
        expect(canPreview(answer.output)).toBe(false)
        expect(submitted).toEqual([])
    })

    it('refuses a Masking over one, located at the design', () => {
        const answer = read([MASKED, DESIGN])

        retrieve(answer, {destination: 'GEE', bands: ['class']})

        expect(answer.output.diagnostics).toEqual([{code: 'NON_IMAGE_OUTPUT', path: [], recipePath: [MASKED.id, DESIGN.id]}])
        expect(submitted).toEqual([])
    })
})

// A point in time over an area drawn on the map.
const RADAR = {
    id: 'radar-1',
    type: 'RADAR_MOSAIC',
    title: 'Radar',
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1], [0, 0]]},
        dates: {targetDate: '2024-06-01'},
        options: {orbits: ['ASCENDING', 'DESCENDING']}
    }
}

const OVER_UNLOADED_AOI = {
    ...RADAR,
    model: {...RADAR.model, aoi: {type: 'RECIPE', id: 'aoi-recipe-1'}}
}

describe('submitting a Remapping with confirmed constraint evidence', () => {
    it.each([
        ['a missing selected band', 'ndvi', false],
        ['a repaired constraint', 'class', true]
    ])('exports only after the requirement is met: %s', (_case, band, allowed) => {
        const options = remappingOptions(band)

        const {recipe, output} = readRetrieveOutput(options)
        const outcome = submitRetrieve({
            read: now => readRetrieveOutput({...options, now}), task: remappingTask, formatTitle: ({name}) => name,
            retrieveOptions: {destination: 'GEE', assetId: 'users/x/remapped', scale: 30, useAllBands: true},
            submitExport
        })

        expect(outcome.status).toBe(allowed ? 'DISPATCH_STARTED' : 'REFUSED')
        if (allowed) {
            expect(submitted.map(({params: {image}}) => [image.recipe.id, image.bands.selection, image.pyramidingPolicy]))
                .toEqual([[recipe.id, ['class'], {class: 'mode'}]])
        } else {
            expect(submitted).toEqual([])
            expect(output.diagnostics).toEqual([{code: 'CONFIGURATION_UNMET', section: 'process.remapping.panel.mapping.button.label'}])
        }
    })
})

const remappingOptions = band => {
    const assetId = 'users/x/classified'
    const recipe = {id: 'remapped', type: 'REMAPPING', title: 'Remapped', model: {
        inputImagery: {images: [{imageId: 'input', type: 'ASSET', id: assetId, includedBands: [{id: 'selected', band: 'class'}]}]},
        legend: {entries: [{id: 'forest', value: 1, label: 'Forest', constraints: [{image: 'input', band, operator: '>', value: 0}]}]}
    }}
    const loadedRecipes = {[recipe.id]: recipe}
    const graph = buildMapDependencyGraph({recipe, loadedRecipes})
    const {description, diagnostics, readiness} = readImageOutput({
        graph,
        declarationFor: ({type}) => recipeType(type)?.imageOutput,
        readinessFor: ({type}) => recipeType(type),
        observationFor: () => ({bands: [{name: 'class', dataType: {arrayDimensions: 0}}], evidence: []})
    })
    const terminal = {status: 'READY', description, diagnostics, readiness, dependencyValidity: {status: 'VALID', diagnostics: []}}
    const definition = {sourceRequirements: [...remappingInputRequirements, ...remappingRequirements]}
    return {
        state: {process: {loadedRecipes, recipeListing: {checkedAt: Date.now()}}},
        recipeId: recipe.id, heldFor: () => terminal, recipeTypeOf: () => definition
    }
}

// The read a panel would make of the first recipe, with the others loaded beside it, retaining `held` if given.
const read = ([recipe, ...others], held = null) => readRetrieveOutput({
    state: {process: {recipeListing: CURRENT_LISTING, loadedRecipes: Object.fromEntries([recipe, ...others].map(record => [record.id, record]))}},
    recipeId: recipe.id,
    heldFor: () => held
})

const retrieve = (read, retrieveOptions, task) => submitRetrieve({
    read: () => read,
    retrieveOptions: {scale: 30, assetId: 'users/x/out', ...retrieveOptions},
    formatTitle: ({name}) => name,
    task,
    submitExport
})
