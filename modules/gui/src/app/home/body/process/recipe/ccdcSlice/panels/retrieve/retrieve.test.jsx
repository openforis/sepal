import {describe, expect, it, vi} from 'vitest'

// The Retrieve panel of CCDC Slice, on what it lets through. Its selection is structured - base bands, measures and
// segment bands - and every combination it asks for is checked against the slice's read of its own output: one the
// output does not hold is refused and named, never dropped from the export. Once the output has answered, a saved
// option it no longer offers goes from the selection. The read and the decision are real.

vi.mock('~/compose', () => ({
    compose: Component => Component,
    composeHoC: () => Component => Component
}))

vi.mock('~/connect', () => ({connect: () => Component => Component}))
vi.mock('~/translate', () => ({msg: key => (Array.isArray(key) ? key.join('.') : key)}))
vi.mock('~/app/home/body/process/recipeFormPanel', () => ({
    RecipeFormPanel: () => null,
    recipeFormPanel: () => Component => Component
}))

vi.mock('~/app/home/body/process/recipeList/projects', () => ({updateProject: () => {}}))
vi.mock('~/app/home/body/process/recipeTypeRegistry', () => ({getRecipeType: () => ({getPreSetVisualizations: () => []})}))

const {sliceOutputBands} = await import('#sepal/recipe/type/ccdcSlice')
const {buildRecipeDependencyGraph} = await import('#sepal/recipe/source/dependencyGraph')
const {readRecipeOutput} = await import('../../../outputs/recipeOutput')
const {Retrieve} = await import('./retrieve')

describe('a selection the slice produces', () => {
    it('can be applied', () => {
        expect(panel(describedRead(), {baseBands: ['ndvi'], bandTypes: ['value']}).decision().status)
            .toBe('RETRIEVABLE')
    })
})

describe('a selection asking for a combination the slice does not produce', () => {
    const asking = {baseBands: ['ndvi', 'nbr'], bandTypes: ['value'], segmentBands: []}

    it('names it', () => {
        expect(panel(describedRead(), asking).decision().missingBandNames).toEqual(['nbr'])
    })
})

describe('a selection naming a measure the slice vocabulary does not know', () => {
    const asking = {baseBands: ['ndvi'], bandTypes: ['value', 'coefs'], segmentBands: []}

    it('is refused rather than read as another measure', () => {
        expect(panel(describedRead(), asking).decision()).toEqual(expect.objectContaining({
            status: 'BLOCKED',
            missingBandNames: ['coefs']
        }))
    })
})

describe('a saved selection once the slice has answered', () => {
    it('keeps the base bands and measures still offered, and drops the rest', () => {
        const instance = panel(describedRead(), {baseBands: ['ndvi', 'nbr'], bandTypes: ['value', 'coefs'], segmentBands: ['tStart']})

        instance.reconcileSelection()

        expect(changes(instance)).toEqual({baseBands: ['ndvi'], bandTypes: ['value']})
    })

    // Both options are offered, as nbr and as ndvi's rmse; only their combination is not. Dropping either would
    // export something else.
    it('leaves a combination the slice does not produce as saved, still named and refused', () => {
        const instance = panel(outputRead(['ndvi', 'ndvi_rmse', 'nbr', 'tStart']), {baseBands: ['ndvi', 'nbr'], bandTypes: ['value', 'rmse']})

        instance.reconcileSelection()

        expect(changes(instance)).toEqual({})
        expect(instance.decision().missingBandNames).toEqual(['nbr_rmse'])
    })

    it('is left as saved while the slice cannot be read', () => {
        const instance = panel(unavailableRead(), {baseBands: ['ndvi', 'nbr'], bandTypes: ['value']})

        instance.reconcileSelection()

        expect(changes(instance)).toEqual({})
    })
})

describe('an open panel whose source became unreachable', () => {
    it('cannot be applied', () => {
        expect(panel(unavailableRead(), {baseBands: ['ndvi'], bandTypes: ['value']}).decision().status).toBe('BLOCKED')
    })
})

const SLICE = {
    id: 'slice-1',
    type: 'CCDC_SLICE',
    projectId: null,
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

const panel = (read, {baseBands = [], bandTypes = [], segmentBands = []} = {}) => {
    const selectionInput = (field, value) => ({value, set: selected => instance.changes[field] = selected})
    const inputs = {
        baseBands: selectionInput('baseBands', baseBands),
        bandTypes: selectionInput('bandTypes', bandTypes),
        segmentBands: selectionInput('segmentBands', segmentBands),
        scale: {value: 30, set: () => {}}, destination: {value: 'GEE'}, assetType: {value: 'Image'}
    }
    const instance = new Retrieve({
        projectId: null,
        retrieveOutput: read,
        readRetrieveOutput: () => read,
        inputs,
        projects: [],
        form: {isInvalid: () => false}
    })
    instance.setState = state => Object.assign(instance.state, state)
    instance.changes = {}
    return instance
}

// What the panel set its selection fields to.
const changes = instance => instance.changes
