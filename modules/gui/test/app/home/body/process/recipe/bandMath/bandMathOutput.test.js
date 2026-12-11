import {afterAll, beforeEach, describe, expect, it} from 'vitest'

import {stubMessages} from '~test/stubMessages.test.fixtures'

// Band Math and Masking over it through their real registrations, shared declarations, the common read and the generic
// Retrieve submission. What an acquisition would retain is resolved by the shared resolver from an observation of Band
// Math's running image; only the sending of the built task is replaced.

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))

const submitted = []
const submitExport = task => submitted.push(task)

const {readImageOutput} = await import('#sepal/recipe/output/readImageOutput')
const {recipeType} = await import('#sepal/recipe/recipeTypeRegistry')
const {addRecipeType} = await import('~/app/home/body/process/recipeTypeRegistry')
const {default: bandMath} = await import('~/app/home/body/process/recipe/bandMath/bandMath')
const {default: remapping} = await import('~/app/home/body/process/recipe/remapping/remapping')
const {retrieveTask: remappingTask} = await import('~/app/home/body/process/recipe/remapping/remappingRecipe')
const {readSourceRequirements, requestGateOf} = await import('~/app/home/body/process/recipe/requirements/sourceRequirements')
const {default: masking} = await import('~/app/home/body/process/recipe/masking/masking')
const {retrieveTask: bandMathTask} = await import('~/app/home/body/process/recipe/bandMath/bandMathRecipe')
const {retrieveTask: maskingTask} = await import('~/app/home/body/process/recipe/masking/maskingRecipe')
const {buildMapDependencyGraph} = await import('~/app/home/body/process/recipe/outputs/mapDependencyGraph')
const {IMAGE_OUTPUT, readRecipeOutput} = await import('~/app/home/body/process/recipe/outputs/recipeOutput')
const {readRetrieveOutput, retrieveDecision} = await import('~/app/home/body/process/recipe/retrieve/retrieveOutput')
const {submitRetrieve} = await import('~/app/home/body/process/recipe/retrieve/recipeTaskSubmitter')
const {retrieveAvailability} = await import('~/app/home/body/process/recipe/requirements/operationAvailability')

afterAll(addRecipeType(bandMath()))
afterAll(addRecipeType(masking()))
afterAll(addRecipeType(remapping()))

beforeEach(() => {
    submitted.length = 0
})

describe('a Band Math recipe\'s output', () => {
    it('offers nothing while its running image is observed, rather than its configured names', () => {
        const output = readOf(BAND_MATH)

        expect(output).toMatchObject({status: 'NEEDS_EVIDENCE', bands: [], acquisition: {kind: 'DESCRIBE'}})
    })

    it('offers its configured bands once its running image is observed', () => {
        const output = readOf(BAND_MATH, OBSERVED)

        expect(output).toMatchObject({status: 'READY', authority: 'DESCRIBED'})
        expect(output.bands.map(({name}) => name)).toEqual(['dem2', 'change', 'coefs'])
    })
})

describe('retrieving a Band Math recipe', () => {
    it('exports scalars averaged and arrays sampled at coarser levels', () => {
        retrieve(BAND_MATH, bandMathTask, 'GEE')

        expect(submitted.map(({params: {image}}) => [image.bands.selection, image.pyramidingPolicy])).toEqual([[
            ['dem2', 'change', 'coefs'],
            {dem2: 'mean', change: 'mean', coefs: 'sample'}
        ]])
    })

    it('offers an array band to Earth Engine alone', () => {
        const output = readOf(BAND_MATH, OBSERVED)

        expect(retrieveDecision({output, pending: false, names: ['coefs']}).destinations)
            .toEqual({GEE: true, DRIVE: false, SEPAL: false})
    })
})

describe('retrieving a Band Math recipe whose calculation reads a band its input does not select', () => {
    // Earth Engine refuses to build such an image, so its output cannot be observed either.
    it('is refused, by Calculations, and submits nothing', () => {
        const recipe = withExpression('i1.swir * 2')
        const {output, pending} = retrieveRead(recipe, UNOBSERVABLE)

        expect(retrieveAvailability({state: stateOf(recipe), recipe, heldFor: heldFor(recipe, UNOBSERVABLE)}).available).toBe(false)
        expect(output.diagnostics).toEqual([{code: 'CONFIGURATION_UNMET', section: 'process.bandMath.panel.calculations.button'}])
        expect(submit({recipe, output, pending}, bandMathTask)).toBe('REFUSED')
        expect(submitted).toEqual([])
    })

    it('is submitted once the calculation is repaired', () => {
        const recipe = withExpression('i1.elevation * 2')
        const {output, pending} = retrieveRead(recipe)

        expect(retrieveAvailability({state: stateOf(recipe), recipe, heldFor: heldFor(recipe)}).available).toBe(true)
        expect(submit({recipe, output, pending}, bandMathTask)).toBe('DISPATCH_STARTED')
        expect(submitted).toHaveLength(1)
    })
})

describe('retrieving a Masking recipe over Band Math', () => {
    // Band Math states its own policies, so Masking's fallback for scalars without one never reaches them.
    it('exports Band Math\'s policies, a scalar named change averaged like any other', () => {
        retrieve(MASKING, maskingTask, 'GEE')

        expect(submitted.map(({params: {image}}) => image.pyramidingPolicy)).toEqual([
            {dem2: 'mean', change: 'mean', coefs: 'sample'}
        ])
    })
})

describe('a Remapping over Band Math with broken calculation references', () => {
    it.each([['expression', 0], ['reducer', 1], ['calculation band', 2]])('holds preview and Retrieve for %s at the dependent input, and recovers', (kind, calculationIndex) => {
        const broken = withExpression(kind === 'expression' ? 'gone.elevation * 2' : 'i1.elevation * 2')
        if (kind === 'reducer') broken.model.calculations.calculations = broken.model.calculations.calculations.map(calc =>
            calc.imageId === 'c-2' ? {...calc, usedBands: [{imageId: 'gone', imageName: 'gone', name: 'elevation'}]} : calc)
        if (kind === 'calculation band') broken.model.calculations.calculations = broken.model.calculations.calculations.map(calc =>
            calc.imageId === 'c-3' ? {...calc, expression: 'c1.gone'} : calc)
        const over = {id: 'over-math', type: 'REMAPPING', model: {
            inputImagery: {images: [{imageId: 'math', type: 'RECIPE_REF', id: BAND_MATH.id, includedBands: [{band: 'dem2'}]}]},
            legend: {entries: [{value: 1}]}
        }}
        const options = {state: stateOf(over, broken), recipe: over, heldFor: heldFor(over, OBSERVED, broken)}
        const reads = readSourceRequirements(options)
        expect(confirmedFindings(reads)).toMatchObject([{
            declaration: {section: {id: 'inputImagery'}},
            item: {id: 'math', path: ['model', 'inputImagery', 'images', 0]},
            verdict: {diagnostic: {
                item: {referenceFeedback: {reference: {id: BAND_MATH.id}, causes: [{id: BAND_MATH.id}]}},
                diagnostics: [{findings: [{
                    code: 'INVALID_CALCULATION',
                    path: ['model', 'calculations', 'calculations', calculationIndex],
                    recipePath: [over.id, BAND_MATH.id]
                }]}]
            }}
        }])
        const refusal = {withdraw: true, read: {refusedBy: BAND_MATH.id}}
        expect(requestGateOf(reads, IMAGE_OUTPUT)).toMatchObject(refusal)
        expect(retrieveAvailability(options)).toMatchObject({available: false, gate: refusal})
        const {output, pending} = readRetrieveOutput({...options, recipeId: over.id})
        expect(submit({recipe: over, output, pending}, remappingTask)).toBe('REFUSED')
        expect(submitted).toEqual([])

        const repairedOptions = {state: stateOf(over, BAND_MATH), recipe: over, heldFor: heldFor(over, OBSERVED, BAND_MATH)}
        const repairedReads = readSourceRequirements(repairedOptions)
        expect(confirmedFindings(repairedReads)).toEqual([])
        expect(requestGateOf(repairedReads, IMAGE_OUTPUT)).toBeNull()
        expect(retrieveAvailability(repairedOptions)).toEqual({available: true, gate: null})
        const repaired = readRetrieveOutput({...repairedOptions, recipeId: over.id})
        expect(submit({recipe: over, ...repaired}, remappingTask)).toBe('DISPATCH_STARTED')
        expect(submitted).toHaveLength(1)
    })
})

const confirmedFindings = reads => reads.filter(({item, verdict}) => item && verdict.status === 'UNSUPPORTED')

// A doubled elevation, a maximum over elevation, and an expression over an input's array band.
const BAND_MATH = {
    id: 'band-math-1',
    type: 'BAND_MATH',
    title: 'Math',
    model: {
        inputImagery: {images: [
            {imageId: 'i-1', name: 'i1', type: 'ASSET', id: 'users/x/dem', includedBands: [{id: 'b1', name: 'elevation'}]},
            {imageId: 'i-2', name: 'i2', type: 'ASSET', id: 'users/x/segments', includedBands: [{id: 'b2', name: 'coefs'}]}
        ]},
        calculations: {calculations: [
            {imageId: 'c-1', name: 'c1', type: 'EXPRESSION', expression: 'i1.elevation * 2', dataType: 'int16',
                usedBands: [{id: 'b1', imageId: 'i-1', name: 'elevation'}], includedBands: [{id: 'b1', name: 'doubled'}]},
            {imageId: 'c-2', name: 'c2', type: 'FUNCTION', reducer: 'max', dataType: 'auto',
                usedBands: [{id: 'b1', imageId: 'i-1', name: 'elevation'}], includedBands: [{id: 'r', name: 'change'}]},
            {imageId: 'c-3', name: 'c3', type: 'EXPRESSION', expression: 'i2.coefs * 2', dataType: 'float',
                usedBands: [{id: 'b2', imageId: 'i-2', name: 'coefs'}], includedBands: [{id: 'b2', name: 'coefs'}]}
        ]},
        outputBands: {outputImages: [
            {imageId: 'c-1', outputBands: [{id: 'b1', name: 'doubled', defaultOutputName: 'doubled', outputName: 'dem2'}]},
            {imageId: 'c-2', outputBands: [{id: 'r', name: 'change', defaultOutputName: 'change'}]},
            {imageId: 'c-3', outputBands: [{id: 'b2', name: 'coefs', defaultOutputName: 'coefs'}]}
        ]}
    }
}

const MASKING = {
    id: 'masking-1',
    type: 'MASKING',
    title: 'Masked',
    model: {
        imageToMask: {type: 'RECIPE_REF', id: BAND_MATH.id},
        imageMask: {type: 'ASSET', id: 'users/x/mask'}
    }
}

// What observing Band Math's running image shows: one band of each dimensionality, under the configured names.
const OBSERVED = [
    {name: 'dem2', dataType: {arrayDimensions: 0}},
    {name: 'change', dataType: {arrayDimensions: 0}},
    {name: 'coefs', dataType: {arrayDimensions: 1}}
]

const RECORDS = {[BAND_MATH.id]: BAND_MATH, [MASKING.id]: MASKING}

// A recipe's read as the session holds it, with what its acquisition would retain once Band Math's running image
// is observed - or nothing retained.
const readOf = (recipe, observed) => {
    const graph = buildMapDependencyGraph({recipe, loadedRecipes: RECORDS})
    const terminal = observed && acquired(graph, observed)
    return readRecipeOutput({recipe, product: {name: 'IMAGE_OUTPUT'}, graph, heldFor: () => terminal})
}

// Its input assets hold the bands it includes of them, and a Masking over it masks by an asset that is observed too.
const INPUT_ASSETS = {
    'users/x/dem': [{name: 'elevation', dataType: {arrayDimensions: 0}}],
    'users/x/segments': [{name: 'coefs', dataType: {arrayDimensions: 1}}],
    'users/x/mask': [{name: 'mask', dataType: {arrayDimensions: 0}}]
}

const acquired = (graph, observed) => {
    const {description, diagnostics, readiness} = readImageOutput({
        graph,
        declarationFor: ({type}) => recipeType(type)?.imageOutput,
        readinessFor: ({type}) => recipeType(type),
        observationFor: ({type, id}) => type === 'ASSET'
            ? INPUT_ASSETS[id] && {bands: INPUT_ASSETS[id], evidence: []}
            : id === BAND_MATH.id ? {bands: observed} : undefined
    })
    return {status: 'READY', description, diagnostics, error: null, dependencyValidity: {status: 'VALID', diagnostics: []}, readiness}
}

const retrieve = (recipe, task, destination) => {
    const output = readOf(recipe, OBSERVED)
    return submitRetrieve({
        read: () => ({recipe, output, pending: false}),
        retrieveOptions: {scale: 30, assetId: 'users/x/out', destination, useAllBands: true},
        formatTitle: ({name}) => name,
        task,
        submitExport
    })
}

const withExpression = expression => ({
    ...BAND_MATH,
    model: {
        ...BAND_MATH.model,
        calculations: {calculations: BAND_MATH.model.calculations.calculations.map(calculation =>
            calculation.imageId === 'c-1' ? {...calculation, expression} : calculation
        )}
    }
})

const stateOf = (recipe, ...records) => ({
    process: {
        loadedRecipes: Object.fromEntries([recipe, ...records].map(record => [record.id, record])),
        recipes: [recipe, ...records].map(({id}) => ({id, revision: 1})),
        recipeListing: {checkedAt: Date.now()},
        saveStates: {},
        tabs: []
    }
})

// What Retrieve decides from as it submits: the session read at that moment.
const retrieveRead = (recipe, observation = OBSERVED) =>
    readRetrieveOutput({state: stateOf(recipe), recipeId: recipe.id, heldFor: heldFor(recipe, observation)})

// What the runtime holds for the recipe's output: Band Math's running image observed - or its observation refused.
const heldFor = (recipe, observation = OBSERVED, ...records) => {
    const graph = buildMapDependencyGraph({recipe, loadedRecipes: Object.fromEntries([recipe, ...records].map(record => [record.id, record]))})
    const terminal = observation === UNOBSERVABLE ? REFUSED_OBSERVATION : acquired(graph, observation)
    return () => terminal
}

const UNOBSERVABLE = 'UNOBSERVABLE'
const REFUSED_OBSERVATION = {status: 'UNAVAILABLE', description: null, diagnostics: [], error: {message: 'Earth Engine refused the image'}}

const retrieveOptions = {scale: 30, assetId: 'users/x/out', destination: 'GEE', useAllBands: true}

const submit = (read, task) => submitRetrieve({read: () => read, retrieveOptions, formatTitle: ({name}) => name, task, submitExport}).status
