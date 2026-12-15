import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {INSTANCE_TYPES} from '../hostingService/instanceTypes.js'
import {fitInstanceType, mergeNeeds, sessionNeeds, usagePattern} from './instanceFit.js'
import {bucketIndex, CORES_EDGES} from './usageBuckets.js'

// Judged against the real catalog: the advice users see is only as good as the prices and sizes the
// fit reads, so the expected types here are the ones a user would actually be told.

describe('fitInstanceType', () => {
    test('an idle m16 session fits t1', () => {
        const fit = fitFor(aUsage({instanceType: 'M6a4xlarge'}))

        assert.equal(fit.type.id, 'T3aSmall')
        assert.ok(Math.abs(fit.wasteRatePerHour - (0.7704 - 0.0204)) < 1e-9)
    })

    test('short bursts keep the cores they burst to', () => {
        const usage = aUsage({
            instanceType: 'M6a4xlarge',
            coresHist: coresHistogram({0.1: 95, 16: 5}),
            activeMinutes: 5,
            peakRamGiB: 4,
        })

        assert.equal(fitFor(usage), null)
    })

    test('never fits fast cores to a type whose cores are slower', () => {
        const usage = aUsage({
            instanceType: 'C8a4xlarge', coresHist: coresHistogram({12: 100}), activeMinutes: 100, peakRamGiB: 4,
        })

        assert.equal(fitFor(usage), null)
    })

    test('the RAM peak, not the average, decides', () => {
        const fit = fitFor(aUsage({instanceType: 'M6a4xlarge', peakRamGiB: 40}))

        assert.equal(fit.type.id, 'R6a2xlarge')
    })

    test('never suggests a burstable type above 0.4 cores', () => {
        const usage = aUsage({
            instanceType: 'M6aXlarge', coresHist: coresHistogram({0.5: 100}), activeMinutes: 100,
        })

        assert.ok(!['T3aSmall', 'T3aMedium'].includes(fitFor(usage).type.id))
    })

    test('compares a session on an SSD type with SSD types only', () => {
        const fit = fitFor(aUsage({instanceType: 'M6id4xlarge'}))

        assert.ok(fit.type.ssdGB > 0)
    })

    test('fits an unused GPU to a type without one', () => {
        const fit = fitFor(aUsage({instanceType: 'G52xlarge', gpuSamples: 100}))

        assert.equal(fit.type.gpuCount, 0)
    })

    test('fits a used GPU only to types with at least as many GPUs', () => {
        const usage = aUsage({instanceType: 'G512xlarge', gpuSamples: 100, gpuActiveMinutes: 100, peakRamGiB: 10})

        assert.equal(fitFor(usage), null)
    })

    test('applies the app requirements as a floor', () => {
        const fit = fitFor(aUsage({instanceType: 'M6a4xlarge'}), {minCpuCount: 0, minRamGiB: 16, minGpuCount: 0})

        assert.ok(fit.type.ramGiB >= 16)
    })

    test('suggests nothing when the session already runs on the cheapest fit', () => {
        assert.equal(fitFor(aUsage({instanceType: 'T3aSmall'})), null)
    })
})

describe('sessionNeeds', () => {
    test('cannot judge GPU use without GPU readings', () => {
        assert.equal(sessionNeeds(aUsage({instanceType: 'G5Xlarge', gpuSamples: 0}), typeOf('G5Xlarge')), null)
    })

    test('needs a tenth of a core when nothing ever ran', () => {
        const needs = sessionNeeds(aUsage(), typeOf('M6a4xlarge'))

        assert.equal(needs.peakCores, 0.1)
    })
})

describe('mergeNeeds', () => {
    test('takes the largest need of each kind', () => {
        const merged = mergeNeeds([
            {cores: 2, ramGiB: 6, gpuUsed: false, peakCores: 1.5, peakRamGiB: 5},
            {cores: 4, ramGiB: 3, gpuUsed: true, peakCores: 3, peakRamGiB: 2},
        ])

        assert.deepEqual(merged, {cores: 4, ramGiB: 6, gpuUsed: true, peakCores: 3, peakRamGiB: 5})
    })
})

describe('usagePattern', () => {
    test('a session that ran nothing was never used', () => {
        assert.equal(usagePattern(aUsage({peakRamGiB: 0.05}), typeOf('M6a4xlarge')), 'neverUsed')
    })

    test('a GPU session that never used its GPU says so', () => {
        const usage = aUsage({instanceType: 'G52xlarge', gpuSamples: 100, activeMinutes: 50})

        assert.equal(usagePattern(usage, typeOf('G52xlarge')), 'gpuUnused')
    })

    test('a session active under 5% of the time is idle', () => {
        assert.equal(usagePattern(aUsage({activeMinutes: 4}), typeOf('M6a4xlarge')), 'idle')
    })

    test('anything else is oversized', () => {
        assert.equal(usagePattern(aUsage({activeMinutes: 50}), typeOf('M6a4xlarge')), 'oversized')
    })
})

const fitFor = (usage, requirements) =>
    fitInstanceType({
        needs: sessionNeeds(usage, typeOf(usage.instanceType)),
        current: typeOf(usage.instanceType),
        catalog: INSTANCE_TYPES,
        requirements,
    })

const typeOf = id => INSTANCE_TYPES.find(type => type.id === id)

const coresHistogram = minutesByCores => {
    const hist = new Array(CORES_EDGES.length + 1).fill(0)
    Object.entries(minutesByCores).forEach(([cores, minutes]) => {
        hist[bucketIndex(Number(cores), CORES_EDGES)] += minutes
    })
    return hist
}

const aUsage = (overrides = {}) => ({
    instanceType: 'M6a4xlarge',
    minutes: 100,
    samples: 100,
    gpuSamples: 0,
    coresHist: coresHistogram({0.1: 100}),
    peakRamGiB: 0.5,
    activeMinutes: 0,
    gpuActiveMinutes: 0,
    ...overrides,
})
