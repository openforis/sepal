import {throwError} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {submitExportTask, submitRetrieve} from '~/app/home/body/process/recipe/retrieve/recipeTaskSubmitter'
import {assessRetrieveSelection, physicalRequest} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'
import {addRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {useRetrieveDelivery} from './retrieveDelivery.test.fixtures'

// Retrieve decides from one read of the session and then builds the export task. The decisions are tested directly
// (assessRetrieveSelection), over a described output; submission is tested through its delivery seam, with the real
// task builder, for what reaches the task and for what is refused before anything is dispatched.
//
// A synthetic recipe type rather than a real one: what is under test is what the submitter does when a type
// declares a date-range provider, declares one that answers nothing, or declares none at all.

const FOR_SUBMISSION = true

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))
const delivery = useRetrieveDelivery()

const registered = []
afterEach(() => registered.splice(0).reverse().forEach(release => release()))

describe('the decision over a described output', () => {
    const decide = ({bands, names, destination = 'GEE', task}) => assessRetrieveSelection({
        output: output(bands), pending: false, names, destination, task
    }, FOR_SUBMISSION)

    describe('for a destination', () => {
        const mixed = [band('array', 'sample', {arrayDimensions: 1}), band('scalar', undefined, {arrayDimensions: 0})]

        it('lets array bands go to Earth Engine, under their resolved policy', () => {
            const {decision, requirements} = decide({bands: mixed, names: ['array']})

            expect(decision).toMatchObject({status: 'RETRIEVABLE'})
            expect(requirements.pyramidingPolicy).toEqual({array: 'sample'})
        })

        it.each(['DRIVE', 'SEPAL'])('lets scalar bands go to %s without requiring or computing a policy', destination => {
            const {decision, requirements} = decide({bands: mixed, names: ['scalar'], destination})

            expect(decision.status).toBe('RETRIEVABLE')
            expect(requirements.pyramidingPolicy).toBeUndefined()
        })

        it('refuses a scalar band with no policy for Earth Engine', () => {
            expect(decide({bands: mixed, names: ['scalar']}).decision)
                .toMatchObject({status: 'BLOCKED', reason: 'INCOMPATIBLE_DESTINATION'})
        })

        it('names a selected band the description does not describe', () => {
            expect(decide({bands: mixed, names: ['array', 'ghost']}).decision)
                .toMatchObject({status: 'BLOCKED', reason: 'MISSING_SELECTION', missingBandNames: ['ghost']})
        })

        it('judges every described band for all bands, ignoring a stale manual selection and filling the scalar from the fallback', () => {
            const retrieveOptions = {useAllBands: true, bands: ['scalar']}
            const {names} = physicalRequest({output: output(mixed), retrieveOptions})

            const {decision, requirements} = decide({bands: mixed, names, task: {fallbackPyramidingPolicy: {'.default': 'mean'}}})

            expect(names).toEqual(['array', 'scalar'])
            expect(decision.status).toBe('RETRIEVABLE')
            expect(requirements.pyramidingPolicy).toEqual({array: 'sample', scalar: 'mean'})
        })
    })

    describe('for the policy of a band the description gives none', () => {
        const scalars = [band('first', undefined, {arrayDimensions: 0}), band('second', undefined, {arrayDimensions: 0})]
        const policyOf = (fallbackPyramidingPolicy, names = ['first', 'second'], bands = scalars) =>
            decide({bands, names, task: {fallbackPyramidingPolicy}})

        it('asks a fallback function for the missing scalar bands only, and keeps the policies resolved', () => {
            const fallback = vi.fn(() => ({first: 'mode', second: 'mean', outside: 'mean'}))
            const bands = [band('resolved', 'sample', {arrayDimensions: 1}), band('second', undefined, {arrayDimensions: 0})]

            const {requirements} = policyOf(fallback, ['resolved', 'second'], bands)

            expect(fallback).toHaveBeenCalledExactlyOnceWith(['second'])
            expect(requirements.pyramidingPolicy).toEqual({resolved: 'sample', second: 'mean'})
        })

        it.each([
            ['its band-specific entry before its default', {first: 'mode', '.default': 'mean'}, {first: 'mode', second: 'mean'}],
            ['its default', {'.default': 'mean'}, {first: 'mean', second: 'mean'}]
        ])('fills them from an object fallback by %s', (_case, fallback, expected) => {
            expect(policyOf(fallback).requirements.pyramidingPolicy).toEqual(expected)
        })

        it.each([
            ['an incomplete object', {first: 'mean'}],
            ['an object with a blank band-specific override', {first: 'mean', second: ' ', '.default': 'mean'}],
            ['an incomplete function result', () => ({first: 'mean', second: ''})]
        ])('refuses when %s does not supply every one', (_case, fallback) => {
            expect(policyOf(fallback).decision.reason).toBe('INCOMPATIBLE_DESTINATION')
        })

        it('does not consult the fallback when every selected policy is resolved', () => {
            const fallback = vi.fn(() => ({scalar: 'mean'}))

            const {requirements} = policyOf(fallback, ['scalar'], [band('scalar', 'mode', {arrayDimensions: 0})])

            expect(fallback).not.toHaveBeenCalled()
            expect(requirements.pyramidingPolicy).toEqual({scalar: 'mode'})
        })

        it.each(['DRIVE', 'SEPAL'])('does not consult it for %s', destination => {
            const fallback = vi.fn(() => ({first: 'mean'}))

            decide({bands: scalars, names: ['first'], destination, task: {fallbackPyramidingPolicy: fallback}})

            expect(fallback).not.toHaveBeenCalled()
        })

        it('does not fill a band whose dimensionality is unknown', () => {
            const fallback = vi.fn(() => ({unknown: 'mean'}))

            expect(policyOf(fallback, ['unknown'], [{name: 'unknown'}]).decision.reason).toBe('UNVERIFIED_SELECTION')
            expect(fallback).not.toHaveBeenCalled()
        })
    })
})

describe('submitting a Retrieve of a recipe type', () => {
    // A recipe type that declares no date-range provider is legitimate - Masking is one - so Retrieve may not
    // call the provider unconditionally.
    it('submits a type that declares no date range, writing none', () => {
        const {tasks} = submit({type: {id: 'SYNTHETIC'}})

        expect(tasks).toHaveLength(1)
        expect(propertiesOf(tasks)).not.toHaveProperty('system:time_start')
        expect(propertiesOf(tasks)).not.toHaveProperty('system:time_end')
    })

    // Only the PROVIDER is optional: a type the registry does not know is not a type that declares no date range.
    it('does not treat an unregistered type as one without a date-range provider', () => {
        const {outcome, tasks} = submit({type: null})

        expect(outcome).toMatchObject({status: 'REFUSED', error: expect.any(TypeError)})
        expect(tasks).toEqual([])
        expect(delivery.events).toEqual([])
    })

    it('writes the range a provider returns, derived from the recipe, reduced through valueOf', () => {
        const getDateRange = vi.fn(() => [instant(1000), instant(2000)])

        const {tasks} = submit({type: {id: 'SYNTHETIC', getDateRange}})

        expect(getDateRange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({id: 'recipe-1', type: 'SYNTHETIC'}))
        expect(propertiesOf(tasks)).toMatchObject({'system:time_start': 1000, 'system:time_end': 2000})
    })

    // A recipe can be configured such that no range is derivable yet, and the export is still valid without them.
    it.each([
        ['undefined', undefined],
        ['null', null],
        ['an empty range', []]
    ])('omits both properties when the provider returns %s', (_name, range) => {
        const {tasks} = submit({type: {id: 'SYNTHETIC', getDateRange: () => range}})

        expect(tasks).toHaveLength(1)
        expect(propertiesOf(tasks)).not.toHaveProperty('system:time_start')
        expect(propertiesOf(tasks)).not.toHaveProperty('system:time_end')
    })

    it('never asks for a range when the caller opted out', () => {
        const getDateRange = vi.fn(() => [instant(1000), instant(2000)])

        const {tasks} = submit({type: {id: 'SYNTHETIC', getDateRange}, task: {includeTimeRange: false}})

        expect(getDateRange).not.toHaveBeenCalled()
        expect(propertiesOf(tasks)).not.toHaveProperty('system:time_start')
    })

    it('reports the submission to analytics once it is dispatched, naming its type and destination', () => {
        const {outcome} = submit({type: {id: 'SYNTHETIC'}})

        expect(outcome.status).toBe('DISPATCH_STARTED')
        expect(delivery.events).toEqual([{event: 'submit_task', props: {recipe_type: 'SYNTHETIC', destination: 'GEE'}}])
    })
})

// The resolved IMAGE_OUTPUT description is the authority for what the task carries. Rejections assert the category
// and that nothing was dispatched, not the wording: the messages are developer-facing.
describe('submitting a Retrieve over a resolved image output', () => {
    it('dispatches the selected bands in the description\'s order, each under the policy it declares by name', () => {
        const {tasks} = submitSelection(['coefs', 'rmse', 'class'], [
            band('class', 'mode'), band('probability', 'mean'), band('coefs', 'sample'), band('rmse', 'someFuturePolicy')
        ])

        expect(imageOf(tasks).bands).toEqual({selection: ['class', 'coefs', 'rmse']})
        expect(imageOf(tasks).pyramidingPolicy).toEqual({class: 'mode', coefs: 'sample', rmse: 'someFuturePolicy'})
    })

    // A legacy caller that states no selection means all bands. They are submitted by name, so what is executed is
    // what the policies describe rather than the producer's default image.
    it.each([
        ['an explicit all-band selection', ['stale'], true],
        ['an absent selection', undefined, undefined]
    ])('submits every described band by name for %s', (_name, selection, useAllBands) => {
        const {tasks} = submitSelection(selection, [band('coefs', 'sample'), band('class', 'mode')], {useAllBands})

        expect(imageOf(tasks).bands).toEqual({selection: ['coefs', 'class']})
        expect(imageOf(tasks).pyramidingPolicy).toEqual({coefs: 'sample', class: 'mode'})
    })

    it('sends a policy only where physical facts decide one', () => {
        const {tasks} = submitSelection(['scalar'], [band('scalar', 'mean', {arrayDimensions: 0})], {destination: 'DRIVE'})

        expect(imageOf(tasks).bands).toEqual({selection: ['scalar']})
        expect(imageOf(tasks)).not.toHaveProperty('pyramidingPolicy')
    })

    it('completes a missing scalar policy from the fallback the caller supplies', () => {
        const {tasks} = submitSelection(['scalar'], [band('scalar', undefined, {arrayDimensions: 0})], {
            task: {fallbackPyramidingPolicy: {'.default': 'mean'}}
        })

        expect(imageOf(tasks).pyramidingPolicy).toEqual({scalar: 'mean'})
    })

    it.each([
        ['an array band for a scalar renderer', ['array'], 'DRIVE', 'INCOMPATIBLE_DESTINATION'],
        ['a selected band the description does not describe', ['array', 'ghost'], 'GEE', 'MISSING_SELECTION'],
        ['an empty selection, not read as all bands', [], 'GEE', 'NO_SELECTION']
    ])('refuses %s, dispatching and reporting nothing', (_case, selection, destination, reason) => {
        const {outcome, tasks} = submitSelection(selection, [band('array', 'sample', {arrayDimensions: 1})], {destination, useAllBands: false})

        expect(outcome).toMatchObject({status: 'REFUSED', decision: {reason}})
        expect(tasks).toEqual([])
        expect(delivery.events).toEqual([])
    })

    // A Masking over CCDC resolves CCDC's bands, but the recipe being submitted is the Masking. A description carrying
    // the inner reference is evidence about a different execution.
    it.each([
        ['a different recipe', {type: 'RECIPE_REF', id: 'ccdc-1'}, /execution/],
        ['an asset sharing its id', {type: 'ASSET', id: 'recipe-1'}, /execution/]
    ])('rejects a description of %s', (_case, executionReference, message) => {
        const {outcome, tasks} = submitWith({executionReference, output: {kind: 'IMAGE', bands: [band('a', 'mean')]}, evidence: []})

        expect(outcome).toMatchObject({status: 'REFUSED', error: {message: expect.stringMatching(message)}})
        expect(tasks).toEqual([])
    })

    // A map product describes an image a layer shows, never what an export builds. The same description without its
    // product identity exports, so the identity alone is what refuses it.
    it('rejects a description of a map product, whose bands and policies would otherwise export', () => {
        const count = resolved({bands: [band('a', 'mean')]})

        expect(submitWith(count).tasks).toHaveLength(1)
        const refused = submitWith({...count, output: {...count.output, product: {name: 'COUNT'}}})

        expect(refused.outcome).toMatchObject({status: 'REFUSED', error: {message: expect.stringMatching(/map product COUNT/)}})
        expect(refused.tasks).toEqual([])
    })

    it.each([
        ['alone', undefined],
        ['beside a fallback policy', {fallbackPyramidingPolicy: {'.default': 'mean'}}]
    ])('refuses a read with no image output description, %s', (_case, task) => {
        const {outcome, tasks} = submitWith(undefined, {task})

        expect(outcome).toMatchObject({status: 'REFUSED', error: {message: expect.stringMatching(/image output description/)}})
        expect(tasks).toEqual([])
    })

    it('does not modify the recipe, the description or their arrays', () => {
        const recipe = recipeOf({retrieveOptions: {destination: 'GEE', bands: ['class', 'coefs']}})
        const description = resolved({bands: [band('coefs', 'sample'), band('class', 'mode')]})
        const before = JSON.stringify({recipe, description})
        const selection = recipe.ui.retrieveOptions.bands

        submitWith(description, {recipe})

        expect(JSON.stringify({recipe, description})).toEqual(before)
        expect(recipe.ui.retrieveOptions.bands).toBe(selection)
    })
})

// The submitter sends the options a command was given rather than whatever the recipe happens to hold, so one value
// must control every task field - a stale stored value must not leak into any of them.
describe('submitting a Retrieve with explicit options', () => {
    const stale = recipeOf({retrieveOptions: {destination: 'SEPAL', bands: ['stale'], scale: 999, assetId: 'stale/id'}})
    const explicit = {destination: 'GEE', bands: ['a', 'b'], scale: 30, assetId: 'users/me/out'}

    it('lets them control the operation, bands, options and task info, whatever the recipe holds', () => {
        const {tasks: [task]} = submitWith(
            resolved({bands: [band('a', 'sample'), band('b', 'mode'), band('stale', 'mean')]}),
            {recipe: stale, retrieveOptions: explicit}
        )

        expect(task.operation).toBe('image.GEE')
        expect(task.params.image).toMatchObject({destination: 'GEE', scale: 30, assetId: 'users/me/out', bands: {selection: ['a', 'b']}})
        expect(task.params.image.pyramidingPolicy).toEqual({a: 'sample', b: 'mode'})
        expect(task.params.taskInfo).toMatchObject({destination: 'GEE', outputPath: 'users/me/out'})
        expect(JSON.stringify(task.params.image)).not.toContain('stale/id')
    })
})

// Earth Engine names the files exported to Drive after the recipe where no prefix is given, so the task names the prefix it
// uses: the export and its task details agree.
describe('naming the files exported to Drive', () => {
    it.each([
        ['none', undefined],
        ['a cleared one', ''],
        ['a blank one', '  ']
    ])('names them after the recipe, given %s', (_case, filenamePrefix) => {
        const {tasks: [task]} = submitPrefixed('DRIVE', filenamePrefix)

        expect(task.params.image.filenamePrefix).toBe('A synthetic recipe')
        expect(task.params.taskInfo.filenamePrefix).toBe('A synthetic recipe')
    })

    it('names them by the prefix given, trimmed', () => {
        const {tasks: [task]} = submitPrefixed('DRIVE', ' field-plots ')

        expect(task.params.image.filenamePrefix).toBe('field-plots')
        expect(task.params.taskInfo.filenamePrefix).toBe('field-plots')
    })

    it('leaves a Workspace export\'s prefix as given', () => {
        const {tasks: [task]} = submitPrefixed('SEPAL', ' field-plots ')

        expect(task.params.image.filenamePrefix).toBe(' field-plots ')
        expect(task.params.taskInfo.filenamePrefix).toBe(' field-plots ')
    })

    const submitPrefixed = (destination, filenamePrefix) => submitWith(
        resolved({bands: [band('a', 'mean')]}),
        {retrieveOptions: {destination, bands: ['a'], filenamePrefix}}
    )
})

// The Retrieve panel has closed by the time the task service answers, so a rejection is reported by whoever
// subscribed to the submission, or not at all.
describe('a task service that rejects the submission', () => {
    it.each([
        ['gives a reason', {status: 400, response: {message: 'operation required'}}, 'operation required'],
        ['gives none', {status: 502, response: null}, undefined]
    ])('is reported to the user when it %s', (_case, rejection, reason) => {
        delivery.response = throwError(() => rejection)

        submitExportTask({operation: 'image.GEE', params: {}})

        expect(delivery.notifications).toEqual([{message: 'process.retrieve.error.submit', error: reason}])
    })
})

const band = (name, pyramidingPolicy, dataType = {arrayDimensions: 0}) => ({
    name,
    ...(dataType !== undefined && {dataType}),
    ...(pyramidingPolicy !== undefined && {pyramidingPolicy})
})

const output = bands => ({status: 'READY', dependencyValidity: {status: 'VALID'}, bands, description: resolved({bands})})

const resolved = ({id = 'recipe-1', bands}) => ({
    executionReference: {type: 'RECIPE_REF', id},
    output: {kind: 'IMAGE', bands},
    evidence: []
})

const recipeOf = ({retrieveOptions = {destination: 'GEE', useAllBands: true}} = {}) => ({
    id: 'recipe-1',
    folderId: 'folder-1',
    type: 'SYNTHETIC',
    title: 'A synthetic recipe',
    model: {dates: {startDate: '2020-01-01'}},
    ui: {retrieveOptions}
})

// A value the submitter is expected to reduce through valueOf(), like the moment instances real providers return.
const instant = millis => ({valueOf: () => millis})

const register = type => {
    if (type) {
        registered.push(addRecipeType({imageSource: true, getPreSetVisualizations: () => [], ...type}))
    }
}

// Submitted over the one-band description a Retrieve read would give of the recipe, through the delivery seam.
const submit = ({type, task}) => submitWith(resolved({bands: [band('band-1', 'mean')]}), {type, task})

const submitSelection = (bands, described, {destination = 'GEE', useAllBands, task} = {}) =>
    submitWith(resolved({bands: described}), {retrieveOptions: {destination, bands, ...(useAllBands !== undefined && {useAllBands})}, task})

const submitWith = (description, {recipe = recipeOf(), retrieveOptions = recipe.ui.retrieveOptions, type = {id: 'SYNTHETIC'}, task} = {}) => {
    register(type)
    const tasks = []
    const outcome = submitRetrieve({
        read: () => ({
            recipe, pending: false,
            output: {
                status: 'READY', dependencyValidity: {status: 'VALID'}, description,
                bands: description?.output.bands || [band('band-1', 'mean')]
            }
        }),
        retrieveOptions,
        task,
        formatTitle: ({name}) => name,
        submitExport: exportTask => tasks.push(exportTask)
    })
    return {outcome, tasks}
}

const propertiesOf = ([task]) => task.params.image.properties

const imageOf = ([task]) => task.params.image
