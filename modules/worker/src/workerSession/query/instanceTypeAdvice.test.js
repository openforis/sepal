import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {INSTANCE_TYPES} from '../../hostingService/instanceTypes.js'
import {bucketIndex, CORES_EDGES} from '../../instanceUsage/usageBuckets.js'
import {instanceTypeAdvice} from './instanceTypeAdvice.js'

// The picker's hint: which type a user's recent sessions on each type would have fitted. Judged on
// the last five sessions, the largest need among them winning, so one heavy job blocks it.

describe('instanceTypeAdvice', () => {
    test('suggests a type from the last five sessions on it', async () => {
        const result = await adviceFor(sessions(5, {instanceType: 'M6a4xlarge'}))

        assert.deepEqual(result.advice.map(({instanceType, suggestedType, sessions}) => ({instanceType, suggestedType, sessions})), [
            {instanceType: 'M6a4xlarge', suggestedType: 'T3aSmall', sessions: 5},
        ])
    })

    test('reports what the sessions needed at most', async () => {
        const usages = [
            ...sessions(4, {instanceType: 'M6a4xlarge'}),
            aSessionUsage({instanceType: 'M6a4xlarge', coresHist: coresHistogram({2: 60}), activeMinutes: 60, ramMaxPct: 9.375}),
        ]

        const [advice] = (await adviceFor(usages)).advice

        assert.partialDeepStrictEqual(advice, {peakCores: 2, peakRamGiB: 6, gpuUsed: false})
    })

    test('one heavy session among the last five blocks the advice', async () => {
        const usages = [
            ...sessions(4, {instanceType: 'M6a4xlarge'}),
            aSessionUsage({instanceType: 'M6a4xlarge', coresHist: coresHistogram({16: 60}), activeMinutes: 60}),
        ]

        assert.deepEqual((await adviceFor(usages)).advice, [])
    })

    test('only the last five sessions count', async () => {
        const usages = [
            ...sessions(5, {instanceType: 'M6a4xlarge', lastHour: hoursAgo(1)}),
            aSessionUsage({instanceType: 'M6a4xlarge', coresHist: coresHistogram({16: 60}), activeMinutes: 60, lastHour: hoursAgo(100)}),
        ]

        assert.equal((await adviceFor(usages)).advice.length, 1)
    })

    test('needs at least three sessions', async () => {
        assert.deepEqual((await adviceFor(sessions(2, {instanceType: 'M6a4xlarge'}))).advice, [])
    })

    test('ignores sessions observed for under 30 minutes', async () => {
        const usages = sessions(5, {instanceType: 'M6a4xlarge', minutes: 29, samples: 29, coresHist: coresHistogram({0.1: 29})})

        assert.deepEqual((await adviceFor(usages)).advice, [])
    })

    test('stays silent below the minimum saving', async () => {
        assert.deepEqual((await adviceFor(sessions(5, {instanceType: 'T3aMedium'}))).advice, [])
    })

    test('skips GPU sessions without GPU readings', async () => {
        assert.deepEqual((await adviceFor(sessions(5, {instanceType: 'G52xlarge', gpuSamples: 0}))).advice, [])
    })

    test('applies the app requirements', async () => {
        const result = await adviceFor(sessions(5, {instanceType: 'M6a4xlarge'}), {minCpuCount: 0, minRamGiB: 16, minGpuCount: 0})

        const suggested = INSTANCE_TYPES.find(({id}) => id === result.advice[0].suggestedType)
        assert.ok(suggested.ramGiB >= 16)
    })

    test('returns nothing unless advice mode is notify', async () => {
        assert.deepEqual(await adviceFor(sessions(5, {instanceType: 'M6a4xlarge'}), undefined, 'log'), {advice: []})
    })

    test('reads sixty days of history', async () => {
        const requested = []
        await instanceTypeAdvice({username: 'alice'}, {
            usageRepo: {recentSessionUsages: async (username, fromTime) => (requested.push({username, fromTime}), [])},
            catalog: INSTANCE_TYPES,
            policy: POLICY,
            clock: () => NOW,
        })

        assert.deepEqual(requested, [{username: 'alice', fromTime: new Date('2026-10-16T12:00:00Z')}])
    })
})

const NOW = new Date('2026-12-15T12:00:00Z')
const POLICY = {mode: 'notify', pickerMinSavingUsdPerHour: 0.1}

const hoursAgo = hours => new Date(NOW.getTime() - hours * 3_600_000)

const adviceFor = (usages, requirements, mode = 'notify') =>
    instanceTypeAdvice({username: 'alice', requirements}, {
        usageRepo: {recentSessionUsages: async () => usages},
        catalog: INSTANCE_TYPES,
        policy: {...POLICY, mode},
        clock: () => NOW,
    })

const coresHistogram = minutesByCores => {
    const hist = new Array(CORES_EDGES.length + 1).fill(0)
    Object.entries(minutesByCores).forEach(([cores, minutes]) => {
        hist[bucketIndex(Number(cores), CORES_EDGES)] += minutes
    })
    return hist
}

let nextSessionId = 1

const sessions = (count, overrides) =>
    Array.from({length: count}, () => aSessionUsage(overrides))

// An idle hour on the session's type, every minute measured.
const aSessionUsage = (overrides = {}) => ({
    sessionId: `s-${nextSessionId++}`,
    instanceType: 'M6a4xlarge',
    minutes: 60,
    samples: 60,
    gpuSamples: 60,
    coresHist: coresHistogram({0.1: 60}),
    ramMaxPct: 1,
    activeMinutes: 0,
    gpuActiveMinutes: 0,
    lastHour: hoursAgo(1),
    ...overrides,
})
