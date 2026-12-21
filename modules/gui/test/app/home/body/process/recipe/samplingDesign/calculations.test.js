import {Subject} from 'rxjs'
import {describe, expect, it} from 'vitest'

import {STRATUM_FRAME} from '#sepal/recipe/samplingDesign/stratumFrame'
import {PROBABILITY_SOURCE} from '#sepal/recipe/samplingDesign/stratumProbabilities'
import {CalculatedResult} from '~/app/home/body/process/recipe/editing/calculatedResult'
import {samplingDesignCalculations} from '~/app/home/body/process/recipe/samplingDesign/calculations'
import {FAILED, OBSERVED, PENDING} from '~/app/home/body/process/sourceRuntime/calculationEvidence'

import {frameOf, selected, sourceOf, stratified, unstratified} from './panels/calculatedResults.test.fixtures'

describe('asking for a sampling calculation', () => {
    it.each([['ONLINE', false], ['BATCH', true]])('uses %s for stale areas and for probabilities with unanswered strata', (eeStrategy, batch) => {
        const areas = stratified({eeStrategy, areas: 'before'}).model
        const proportions = stratified({areas: 'after', proportions: {frame: 'after', rows: [{stratum: 2, proportion: 0.5}], eeStrategy}}).model

        const areaRun = calculation(areas, 'stratumAreas')
        const probabilityRun = calculation(proportions, 'stratumProbabilities')
        areaRun.observe(STRATUM_FRAME, frameOf(areas, {digest: 'after'}))
        probabilityRun.observe(STRATUM_FRAME, frameOf(proportions, {digest: 'after'}))
        probabilityRun.observe(PROBABILITY_SOURCE, sourceOf(proportions))

        expect(areaRun.requests).toEqual([expect.objectContaining({batch, evidence: true, band: 'class'})])
        expect(probabilityRun.requests).toEqual([expect.objectContaining({batch, evidence: true, probabilityBand: 'p'})])
    })

    it.each([
        ['missing', selected().model],
        ['unversioned on disk', stratified({}).model],
        ['stale', stratified({areas: 'before'}).model]
    ])('waits for the frame before calculating %s areas', (_state, model) => {
        const {observe, requests} = calculation(model, 'stratumAreas')

        expect(requests).toEqual([])

        observe(STRATUM_FRAME, frameOf(model, {digest: 'after'}))

        expect(requests).toHaveLength(1)
    })

    it.each([{empty: true}, {}])('waits for both dependencies of automatic proportions', proportions => {
        const model = unstratified(proportions).model
        const {observe, requests} = calculation(model, 'stratumProbabilities')

        observe(STRATUM_FRAME, frameOf(model, {digest: 'aoi'}))
        expect(requests).toEqual([])

        observe(PROBABILITY_SOURCE, sourceOf(model))
        expect(requests).toHaveLength(1)
    })

    it('does not ask for areas over evidence that failed or cannot report replacement', () => {
        const model = selected().model
        const {binding, observe, requests} = calculation(model, 'stratumAreas')

        observe(STRATUM_FRAME, null, FAILED)
        expect(binding.awaiting()).toBe(FAILED)

        observe(STRATUM_FRAME, frameOf(model, {unversioned: ['gs://bucket/strata.tif']}))
        expect(binding.awaiting()).toBe('UNVERSIONED')
        expect(requests).toEqual([])
    })

    it('keeps current areas through a new revision with the same frame and recalculates once it changes', () => {
        const model = stratified({areas: 'frame'}).model
        const {observe, requests} = calculation(model, 'stratumAreas')

        observe(STRATUM_FRAME, frameOf(model, {}))
        observe(STRATUM_FRAME, frameOf(model, {revision: 2}))
        expect(requests).toEqual([])

        observe(STRATUM_FRAME, frameOf(model, {revision: 3, digest: 'changed'}))
        expect(requests).toHaveLength(1)
    })

    it('uses the probability source digest to decide when to recalculate proportions', () => {
        const model = stratified({areas: 'frame', proportions: {frame: 'frame'}}).model
        const {observe, requests} = calculation(model, 'stratumProbabilities')

        observe(STRATUM_FRAME, frameOf(model, {}))
        observe(PROBABILITY_SOURCE, sourceOf(model))
        observe(PROBABILITY_SOURCE, sourceOf(model, {revision: 2}))
        expect(requests).toEqual([])

        observe(PROBABILITY_SOURCE, sourceOf(model, {revision: 3, digest: 'changed'}))
        expect(requests).toEqual([expect.objectContaining({probability: {type: 'RECIPE_REF', id: 'probability-1'}})])
    })

    it('does not read a probability source for manually entered proportions', () => {
        const model = stratified({proportions: {manual: true}}).model
        const {dependencies, requests} = calculation(model, 'stratumProbabilities')

        expect(dependencies).not.toContain(PROBABILITY_SOURCE)
        expect(requests).toEqual([])
    })
})

const calculation = (model, id) => {
    const changes = new Map()
    const evidence = new Map()
    const dependencies = []
    const requests = []
    const schedule = new Set()
    const settle = () => {
        for (const work of schedule) {
            schedule.delete(work)
            work()
        }
    }
    const request$ = request => {
        requests.push(request)
        return new Subject()
    }
    const sourceRuntime = {
        watchDependencyQuestion$: ({dependency}) => {
            dependencies.push(dependency)
            const updates = new Subject()
            changes.set(dependency, updates)
            return updates
        },
        dependencyEvidence: ({dependency}) => evidence.get(dependency) || {status: PENDING},
        calculate$: ({request$}) => request$()
    }
    const declarations = samplingDesignCalculations({areaPerStratum$: request$, probabilityPerStratum$: request$})
    const declaration = declarations.find(item => item.id === id)
    const binding = new CalculatedResult({
        recipe: {read: () => ({model}), gate: () => null},
        declaration, sourceRuntime, valuesToModel: values => values, onChange: () => {},
        schedule: work => {
            schedule.add(work)
            return () => schedule.delete(work)
        }
    })
    binding.update(model[declaration.panel])
    settle()
    const observe = (dependency, current, status = OBSERVED) => {
        evidence.set(dependency, {status, evidence: current})
        changes.get(dependency)?.next()
        settle()
    }
    return {binding, dependencies, observe, requests}
}
