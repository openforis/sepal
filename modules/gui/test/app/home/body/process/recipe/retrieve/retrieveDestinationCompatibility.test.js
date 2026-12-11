import {describe, expect, it} from 'vitest'

import {outputDecision, physicalRequest, retrieveDecision} from '~/app/home/body/process/recipe/retrieve/retrieveOutput'

// Which destinations an output allows and whether it can be retrieved at all, as the Retrieve panel decides them from
// its owner's read: one decision, over the physical schema the output describes. How the panel offers, reconciles and
// submits by it is covered through the real panel in masking/panels/retrieve/retrieveBandChoice.test.jsx, and what a
// submission carries in recipeTaskSubmitter.test.js.

const ALL = {GEE: true, DRIVE: true, SEPAL: true}
const EARTH_ENGINE_ONLY = {GEE: true, DRIVE: false, SEPAL: false}
// Every declared type's migration fallback, for its verified scalar bands.
const task = {fallbackPyramidingPolicy: {'.default': 'mean'}}

describe('the destinations of a resolved image output', () => {
    const arrays = [band('first', 1, 'sample'), band('second', 2, 'sample')]
    const mixed = [band('array', 1, 'sample'), band('scalar', 0)]

    it.each([
        ['no manual selection over arrays alone', arrays, {bands: []}, EARTH_ENGINE_ONLY, 'BLOCKED', 'NO_SELECTION'],
        ['no manual selection beside a verified scalar', mixed, {bands: []}, ALL, 'BLOCKED', 'NO_SELECTION'],
        ['a scalar-only manual selection', mixed, {bands: ['scalar']}, ALL, 'RETRIEVABLE', null],
        ['an array added to a scalar selection', mixed, {bands: ['scalar', 'array']}, EARTH_ENGINE_ONLY, 'RETRIEVABLE', null],
        ['all bands over a mixed schema, ignoring a scalar selection kept beside it', mixed, {bands: ['scalar'], useAllBands: true}, EARTH_ENGINE_ONLY, 'RETRIEVABLE', null],
        ['all bands over verified scalars alone', [band('first', 0), band('second', 0)], {bands: [], useAllBands: true}, ALL, 'RETRIEVABLE', null]
    ])('are decided for %s', (_case, bands, retrieveOptions, destinations, status, reason) => {
        const {names} = physicalRequest({output: output(bands), retrieveOptions})

        const decision = retrieveDecision({output: output(bands), pending: false, names, task})

        expect(decision).toMatchObject({status, reason, destinations})
    })

    it.each([
        ['unknown dimensionality', [band('unknown', undefined, 'sample')], ['unknown'], 'UNVERIFIED_SELECTION'],
        ['a selected band absent from the description', [band('scalar', 0)], ['missing'], 'MISSING_SELECTION']
    ])('fail closed for %s, offering no destination', (_case, bands, names, reason) => {
        expect(retrieveDecision({output: output(bands), pending: false, names}))
            .toMatchObject({status: 'BLOCKED', reason, destinations: null})
    })

    it('blocks a destination the selection cannot go to, once one is chosen', () => {
        expect(retrieveDecision({output: output(mixed), pending: false, names: ['array', 'scalar'], destination: 'DRIVE', task}))
            .toMatchObject({status: 'BLOCKED', reason: 'INCOMPATIBLE_DESTINATION', destinations: EARTH_ENGINE_ONLY})
    })
})

describe('an output that is not yet, or cannot be, resolved', () => {
    const scalar = [band('scalar', 0)]
    const decide = read => retrieveDecision({...read, names: ['scalar']})

    it('is resolving while its read is outstanding, holding every choice', () => {
        expect(decide({output: unresolved('NEEDS_EVIDENCE'), pending: true})).toMatchObject({status: 'RESOLVING'})
    })

    it.each(['UNAVAILABLE', 'INVALID'])('is blocked once its read has %s, whatever the failure said', status => {
        expect(decide({output: unresolved(status), pending: false}))
            .toMatchObject({status: 'BLOCKED', reason: 'UNRESOLVED_OUTPUT'})
    })

    // A description is what the recipe's providers read; whether it can run depends on the whole closure.
    it.each([
        ['unsound', {status: 'INVALID', diagnostics: [{code: 'CYCLIC_DEPENDENCY'}]}],
        ['of unknown soundness', null]
    ])('is blocked for a description whose dependencies are %s', (_case, dependencyValidity) => {
        expect(decide({output: output(scalar, dependencyValidity), pending: false}))
            .toMatchObject({status: 'BLOCKED', reason: 'UNSOUND_DEPENDENCIES'})
    })

    // Its choices are its own, so only whether the output could run holds a request about something other than bands.
    it('holds a request that is not about the output\'s bands by the output alone, until it can run', () => {
        expect(outputDecision({output: unresolved('NEEDS_EVIDENCE'), pending: true}).status).toBe('RESOLVING')
        expect(outputDecision({output: output([band('count', 0)]), pending: false}).status).toBe('RETRIEVABLE')
    })
})

function band(name, arrayDimensions, pyramidingPolicy) {
    return {
        name,
        ...(arrayDimensions !== undefined && {dataType: {arrayDimensions}}),
        ...(pyramidingPolicy && {pyramidingPolicy})
    }
}

function output(bands, dependencyValidity = {status: 'VALID', diagnostics: []}) {
    return {status: 'READY', dependencyValidity, readiness: null, bands, description: null}
}

function unresolved(status) {
    return {status, dependencyValidity: null, bands: [], description: null}
}
