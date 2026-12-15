import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {createInstanceUsageComponent} from './index.js'

const flush = () => new Promise(resolve => setImmediate(resolve))

describe('instanceUsage component', () => {
    it('start() runs an immediate sampling tick; stop() clears the timers', async () => {
        const calls = []
        const component = createInstanceUsageComponent({
            sessionRepo: {sessions: async () => (calls.push('sessions'), [])},
            usageRepo: {
                insertSample: async () => calls.push('insert'),
                rollupHours: async () => calls.push('rollup'),
                rollupMissingHistograms: async () => 0,
                pruneSamples: async () => (calls.push('pruneSamples'), 0),
                pruneHourly: async () => (calls.push('pruneHourly'), 0),
            },
            stats: {containerStats: async () => ({}), gpuStats: async () => ''},
            instanceTypes: [{id: 'T3aSmall', cpuCount: 2, ramBytes: 1, gpuCount: 0}],
            usageMetrics: {update: () => calls.push('metrics')},
            samplingIntervalSeconds: 3600, // no second tick during the test
        })
        component.start()
        await flush()
        assert.ok(calls.includes('sessions'))  // sampler ran immediately
        assert.ok(calls.includes('metrics'))
        assert.ok(calls.includes('rollup'))    // rollup job ran immediately
        assert.ok(calls.includes('pruneSamples'))
        assert.ok(calls.includes('pruneHourly'))
        component.stop()
    })

    it('the rollup job also rebuilds missing histograms while the samples are kept', async () => {
        const rebuilt = []
        const component = createInstanceUsageComponent({
            sessionRepo: {sessions: async () => []},
            usageRepo: {
                insertSample: async () => {},
                rollupHours: async () => {},
                rollupMissingHistograms: async days => (rebuilt.push(days), 0),
                pruneSamples: async () => 0,
                pruneHourly: async () => 0,
            },
            stats: {containerStats: async () => ({}), gpuStats: async () => ''},
            instanceTypes: [],
            usageMetrics: {update: () => {}},
            samplingIntervalSeconds: 3600,
            sampleRetentionDays: 30,
        })
        component.start()
        await flush()
        component.stop()

        assert.deepEqual(rebuilt, [30])
    })

    it('runs the usage advice job only when advice is enabled', async () => {
        const runs = []
        const start = mode => {
            const component = createInstanceUsageComponent({
                sessionRepo: {sessions: async () => []},
                usageRepo: {
                    insertSample: async () => {},
                    rollupHours: async () => {},
                    rollupMissingHistograms: async () => 0,
                    pruneSamples: async () => 0,
                    pruneHourly: async () => 0,
                },
                stats: {containerStats: async () => ({}), gpuStats: async () => ''},
                instanceTypes: [],
                usageMetrics: {update: () => {}},
                samplingIntervalSeconds: 3600,
                advice: {mode, run: async () => runs.push(mode)},
            })
            component.start()
            return component
        }

        const off = start('off')
        const log = start('log')
        await flush()
        off.stop()
        log.stop()

        assert.deepEqual(runs, ['log'])
    })
})
