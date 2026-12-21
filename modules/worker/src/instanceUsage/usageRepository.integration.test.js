import assert from 'node:assert/strict'
import {join} from 'node:path'
import {after, before, beforeEach, describe, test} from 'node:test'

import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'
import {createTestDb} from '#sepal/testSupport/db/testDb'

import {bucketIndex, CORES_EDGES, GPU_EDGES, RAM_EDGES_GIB} from './usageBuckets.js'
import {UsageRepository} from './usageRepository.js'

// The clock is pinned, so the rollup and retention windows are exact. Hourly rows are written directly
// only for hours the rollup can no longer reach — it heals the last few hours and nothing older.

describe('UsageRepository', () => {
    let testDb
    let repository

    before(async () => {
        configureNoLogging()
        testDb = await createTestDb({name: 'worker_usage', migrations: MIGRATIONS_PATH})
    })

    beforeEach(async () => {
        await testDb.reset()
        repository = new UsageRepository(testDb.db, () => NOW, {cpuCountByType: CPU_COUNT_BY_TYPE})
    })

    after(() => testDb?.remove())

    describe('latestForSessions', () => {
        test('reports the newest sample of each session', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 10}))
            await repository.insertSample(aSample({sampleTime: at('09:11'), cpuPct: 20}))
            await repository.insertSample(aSample({sessionId: ANOTHER_SESSION_ID, cpuPct: 99}))

            const latest = await repository.latestForSessions([SESSION_ID, ANOTHER_SESSION_ID])

            assert.equal(latest.get(SESSION_ID).cpuPct, 20)
            assert.deepEqual(latest.get(SESSION_ID).sampleTime, at('09:11'))
            assert.equal(latest.get(ANOTHER_SESSION_ID).cpuPct, 99)
        })

        // The report shows rx+tx summed, matching what the busy verdict thresholds. A sample with no
        // network counters at all (a first tick, or a container without a network) is null, not 0:
        // "not measured" and "measured as idle" are different claims.
        test('sums the network counters, and reports nothing when neither was measured', async () => {
            await repository.insertSample(aSample({netRxBytesPerS: 100, netTxBytesPerS: 200}))
            await repository.insertSample(aSample({
                sessionId: ANOTHER_SESSION_ID, netRxBytesPerS: null, netTxBytesPerS: null,
            }))

            const latest = await repository.latestForSessions([SESSION_ID, ANOTHER_SESSION_ID])

            assert.equal(latest.get(SESSION_ID).netBytesPerS, 300)
            assert.equal(latest.get(ANOTHER_SESSION_ID).netBytesPerS, null)
        })

        test('reports nothing for no sessions at all', async () => {
            const latest = await repository.latestForSessions([])

            assert.equal(latest.size, 0)
        })
    })

    describe('sessionHistory', () => {
        test('averages the session\'s samples per bucket, oldest first, each timed by its newest sample', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:00'), cpuPct: 10, ramPct: 20}))
            await repository.insertSample(aSample({sampleTime: at('09:01'), cpuPct: 30, ramPct: 40}))
            await repository.insertSample(aSample({sampleTime: at('09:02'), cpuPct: 50, ramPct: 60}))

            const history = await repository.sessionHistory(SESSION_ID, {fromTime: at('09:00'), bucketSeconds: 120})

            assert.deepEqual(history.map(({sampleTime, cpuPct, ramPct}) => ({sampleTime, cpuPct, ramPct})), [
                {sampleTime: at('09:01'), cpuPct: 20, ramPct: 30},
                {sampleTime: at('09:02'), cpuPct: 50, ramPct: 60}
            ])
        })

        test('leaves out other sessions and samples from before fromTime', async () => {
            await repository.insertSample(aSample({sampleTime: at('08:59')}))
            await repository.insertSample(aSample({sampleTime: at('09:05')}))
            await repository.insertSample(aSample({sessionId: ANOTHER_SESSION_ID, sampleTime: at('09:05')}))

            const history = await repository.sessionHistory(SESSION_ID, {fromTime: at('09:00'), bucketSeconds: 60})

            assert.deepEqual(history.map(({sampleTime}) => sampleTime), [at('09:05')])
        })

        test('reports percentage averages to six decimals and network averages to four', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:00'), cpuPct: 10, netRxBytesPerS: 1, netTxBytesPerS: 0}))
            await repository.insertSample(aSample({sampleTime: at('09:01'), cpuPct: 20, netRxBytesPerS: 2, netTxBytesPerS: 0}))
            await repository.insertSample(aSample({sampleTime: at('09:02'), cpuPct: 25.01, netRxBytesPerS: 2, netTxBytesPerS: 0}))

            const [bucket] = await repository.sessionHistory(SESSION_ID, {fromTime: at('09:00'), bucketSeconds: 180})

            assert.equal(bucket.cpuPct, 18.336667)
            assert.equal(bucket.netBytesPerS, 1.6667)
        })

        test('averages the GPU memory used per bucket', async () => {
            await repository.insertSample(gpuSample({sampleTime: at('09:00'), gpuPct: 10, gpuRamBytes: 2 * GIB}))
            await repository.insertSample(gpuSample({sampleTime: at('09:01'), gpuPct: 20, gpuRamBytes: 4 * GIB}))

            const [bucket] = await repository.sessionHistory(GPU_SESSION_ID, {fromTime: at('09:00'), bucketSeconds: 120})

            assert.equal(bucket.gpuRamBytes, 3 * GIB)
        })

        test('sums the network counters, and reports no GPU where none was measured', async () => {
            await repository.insertSample(aSample({netRxBytesPerS: 100, netTxBytesPerS: 200, gpuPct: null}))

            const [sample] = await repository.sessionHistory(SESSION_ID, {fromTime: at('09:00'), bucketSeconds: 60})

            assert.equal(sample.netBytesPerS, 300)
            assert.equal(sample.gpuPct, null)
        })
    })

    describe('rollupHours', () => {
        test('aggregates each whole hour in the window, and rerunning it changes nothing', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 10, gpuPct: 40}))
            await repository.insertSample(aSample({sampleTime: at('09:20'), cpuPct: 30, gpuPct: 60}))

            await repository.rollupHours(2)
            await repository.rollupHours(2)

            const rows = await storedHourlyRows()
            assert.equal(rows.length, 1)
            assert.equal(rows[0].session_id, SESSION_ID)
            assert.deepEqual(new Date(rows[0].hour), at('09:00'))
            assert.equal(rows[0].sample_count, 2)
            assert.equal(Number(rows[0].cpu_avg), 20)
            assert.equal(Number(rows[0].cpu_max), 30)
            assert.equal(Number(rows[0].gpu_max), 60)
            assert.equal(Number(rows[0].net_avg_bytes_per_s), 300)
        })

        test('leaves out samples from outside the window it heals', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:10')}))
            await repository.insertSample(aSample({sampleTime: at('06:10')}))

            await repository.rollupHours(2)

            const rows = await storedHourlyRows()
            assert.deepEqual(
                rows.map(row => new Date(row.hour).toISOString()),
                [at('09:00').toISOString()]
            )
        })

        test('buckets each minute by absolute cores, RAM GiB and GPU percent', async () => {
            await repository.insertSample(aSample({
                instanceType: SIXTEEN_CORE_TYPE, sampleTime: at('09:10'), cpuPct: 50, ramBytes: 3 * GIB,
            }))
            await repository.insertSample(aSample({
                instanceType: SIXTEEN_CORE_TYPE, sampleTime: at('09:20'), cpuPct: 0, ramBytes: Math.round(0.2 * GIB),
            }))

            await repository.rollupHours(2)

            const [row] = await storedHourlyRows()
            assert.equal(row.cores_hist[bucketIndex(8, CORES_EDGES)], 1)
            assert.equal(row.cores_hist[0], 1)
            assert.equal(row.ram_hist[bucketIndex(3, RAM_EDGES_GIB)], 1)
            assert.equal(row.ram_hist[0], 1)
            assert.equal(row.gpu_hist, null)
            assert.equal(row.active_minutes, 1)
            assert.equal(row.gpu_active_minutes, 0)
        })

        test('counts a minute active on network alone', async () => {
            await repository.insertSample(aSample({cpuPct: 0, netRxBytesPerS: 60000, netTxBytesPerS: 0}))

            await repository.rollupHours(2)

            const [row] = await storedHourlyRows()
            assert.equal(row.active_minutes, 1)
        })

        test('buckets GPU percent and counts the minutes the GPU was used', async () => {
            await repository.insertSample(gpuSample({sampleTime: at('09:10'), cpuPct: 0, gpuPct: 40}))
            await repository.insertSample(gpuSample({sampleTime: at('09:20'), cpuPct: 0, gpuPct: 0}))

            await repository.rollupHours(2)

            const [row] = await storedHourlyRows()
            assert.equal(row.gpu_hist.length, GPU_EDGES.length + 1)
            assert.equal(row.gpu_hist[bucketIndex(40, GPU_EDGES)], 1)
            assert.equal(row.gpu_hist[0], 1)
            assert.equal(row.gpu_active_minutes, 1)
        })

        test('leaves the cores histogram out for an instance type it does not know', async () => {
            await repository.insertSample(aSample({instanceType: 'Retired', cpuPct: 50}))

            await repository.rollupHours(2)

            const [row] = await storedHourlyRows()
            assert.equal(row.cores_hist, null)
            assert.notEqual(row.active_minutes, null)
        })
    })

    describe('sessionUsages', () => {
        test('reports each session\'s minutes since activation, bucketed', async () => {
            await repository.insertSample(aSample({sampleTime: at('08:59'), cpuPct: 100}))
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 50, ramBytes: 3 * GIB}))
            await repository.insertSample(aSample({sampleTime: at('09:11'), cpuPct: null, ramBytes: GIB, netRxBytesPerS: 0, netTxBytesPerS: 0}))
            await repository.insertSample(aSample({sessionId: ANOTHER_SESSION_ID, sampleTime: at('09:10')}))

            const usages = await repository.sessionUsages([
                {id: SESSION_ID, instanceType: INSTANCE_TYPE, activeTime: at('09:00')},
            ])

            assert.deepEqual([...usages.keys()], [SESSION_ID])
            const usage = usages.get(SESSION_ID)
            assert.partialDeepStrictEqual(usage, {
                instanceType: INSTANCE_TYPE, minutes: 2, samples: 1, gpuSamples: 0,
                peakRamGiB: 3, activeMinutes: 1, gpuActiveMinutes: 0,
            })
            assert.equal(usage.coresHist[bucketIndex(1, CORES_EDGES)], 1)
        })
    })

    describe('recentSessionUsages', () => {
        test('merges each session\'s hourly histograms and leaves out hours without them', async () => {
            await repository.insertSample(aSample({sampleTime: at('08:10'), cpuPct: 50, ramPct: 30}))
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 0, ramPct: 60}))
            await repository.rollupHours(2)
            await givenRolledUpHour({sessionId: SESSION_ID, hour: at('07:00'), ramMax: 99})
            await repository.insertSample(aSample({sessionId: ANOTHER_SESSION_ID, username: ANOTHER_USERNAME}))
            await repository.rollupHours(2)

            const usages = await repository.recentSessionUsages(USERNAME, FROM_TIME)

            assert.equal(usages.length, 1)
            assert.partialDeepStrictEqual(usages[0], {
                sessionId: SESSION_ID, instanceType: INSTANCE_TYPE, minutes: 2, samples: 2,
                ramMaxPct: 60, activeMinutes: 1, lastHour: at('09:00'),
            })
            assert.equal(usages[0].coresHist[bucketIndex(1, CORES_EDGES)], 1)
            assert.equal(usages[0].coresHist[0], 1)
        })
    })

    describe('rollupMissingHistograms', () => {
        test('re-rolls the hours rolled up before histograms existed, once', async () => {
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 0}))
            await givenRolledUpHour({sessionId: SESSION_ID, hour: at('09:00')})

            const first = await repository.rollupMissingHistograms(30)
            const second = await repository.rollupMissingHistograms(30)

            const [row] = await storedHourlyRows()
            assert.equal(first, 1)
            assert.equal(second, 0)
            assert.equal(row.active_minutes, 0)
            assert.equal(row.cores_hist.length, CORES_EDGES.length + 1)
        })

        test('leaves alone hours whose samples are gone', async () => {
            await givenRolledUpHour({sessionId: SESSION_ID, hour: at('09:00')})

            assert.equal(await repository.rollupMissingHistograms(30), 0)
        })
    })

    describe('userUsageRollup', () => {
        // Weighted by sample_count, with a denominator per metric: a GPU average must be weighted over
        // the GPU hours alone, not over every hour the user ran. Two samples in one hour against one in
        // the next is enough to tell a weighted sum from a plain one.
        test('weights each metric over the hours in which it was measured', async () => {
            await repository.insertSample(aSample({sampleTime: at('08:10'), cpuPct: 10}))
            await repository.insertSample(aSample({sampleTime: at('08:20'), cpuPct: 10}))
            await repository.insertSample(aSample({sampleTime: at('09:10'), cpuPct: 40}))
            await repository.insertSample(gpuSample({sampleTime: at('08:10'), gpuPct: null}))
            await repository.insertSample(gpuSample({sampleTime: at('08:20'), gpuPct: null}))
            await repository.insertSample(gpuSample({sampleTime: at('09:10'), gpuPct: 80}))
            await repository.rollupHours(2)

            const rollup = await repository.userUsageRollup(USERNAME, FROM_TIME, TO_TIME)

            const cpuOnly = rollup.find(({instanceType}) => instanceType === INSTANCE_TYPE)
            const withGpu = rollup.find(({instanceType}) => instanceType === GPU_INSTANCE_TYPE)
            assert.equal(cpuOnly.hours, 2)
            assert.equal(cpuOnly.cpuWeight, 3)
            assert.equal(cpuOnly.cpuSum, 2 * 10 + 1 * 40)
            assert.equal(cpuOnly.cpuMax, 40)
            assert.equal(withGpu.hours, 2)
            assert.equal(withGpu.gpuWeight, 1)
            assert.equal(withGpu.gpuSum, 1 * 80)
            assert.equal(withGpu.gpuMax, 80)
        })

        test('leaves out hours outside the window and hours of other users', async () => {
            await givenRolledUpHour({hour: at('09:00')})
            await givenRolledUpHour({sessionId: 'old', hour: new Date('2026-06-01T00:00:00Z')})
            await givenRolledUpHour({sessionId: 'later', hour: TO_TIME})
            await givenRolledUpHour({sessionId: 'x', username: ANOTHER_USERNAME, hour: at('09:00')})

            const rollup = await repository.userUsageRollup(USERNAME, FROM_TIME, TO_TIME)

            assert.equal(rollup.length, 1)
            assert.partialDeepStrictEqual(rollup, [{instanceType: INSTANCE_TYPE, hours: 1}])
        })

        test('rolls up every user when no user is named', async () => {
            await givenRolledUpHour({hour: at('09:00')})
            await givenRolledUpHour({sessionId: 'x', username: ANOTHER_USERNAME, hour: at('09:00')})

            const rollup = await repository.userUsageRollup(null, FROM_TIME, TO_TIME)

            assert.partialDeepStrictEqual(rollup, [{instanceType: INSTANCE_TYPE, hours: 2}])
        })

        test('reports nothing for a user with no recorded hours', async () => {
            const rollup = await repository.userUsageRollup('nobody', FROM_TIME, TO_TIME)

            assert.deepEqual(rollup, [])
        })
    })

    describe('topUsersRollup', () => {
        test('ranks each type\'s users by hours and keeps the top ones', async () => {
            await givenHours({sessionId: 'a', username: 'alice', hours: ['07:00', '08:00', '09:00']})
            await givenHours({sessionId: 'b', username: 'bob', hours: ['08:00', '09:00']})
            await givenHours({sessionId: 'c', username: 'carol', hours: ['08:00']})
            await givenHours({sessionId: 'g', username: 'carol', instanceType: GPU_INSTANCE_TYPE, hours: ['08:00']})

            const rows = await repository.topUsersRollup(FROM_TIME, TO_TIME, 2)

            const usersOf = type => rows
                .filter(({instanceType}) => instanceType === type)
                .map(({username, hours}) => [username, hours])
            assert.deepEqual(usersOf(INSTANCE_TYPE), [['alice', 3], ['bob', 2]])
            assert.deepEqual(usersOf(GPU_INSTANCE_TYPE), [['carol', 1]])
        })

        test('sums a user\'s hours across their sessions', async () => {
            await givenHours({sessionId: SESSION_ID, hours: ['09:00']})
            await givenHours({sessionId: ANOTHER_SESSION_ID, hours: ['08:00', '09:00']})

            const rows = await repository.topUsersRollup(FROM_TIME, TO_TIME, 10)

            assert.equal(rows.length, 1)
            assert.partialDeepStrictEqual(rows[0], {instanceType: INSTANCE_TYPE, username: USERNAME, hours: 3})
        })

        test('weights each metric by sample count', async () => {
            await givenRolledUpHour({hour: at('08:00'), sampleCount: 60, cpuAvg: 10})
            await givenRolledUpHour({hour: at('09:00'), sampleCount: 30, cpuAvg: 40})

            const [row] = await repository.topUsersRollup(FROM_TIME, TO_TIME, 10)

            assert.equal(row.cpuWeight, 90)
            assert.equal(row.cpuSum, 60 * 10 + 30 * 40)
            assert.equal(row.gpuWeight, 0)
            assert.equal(row.gpuMax, null)
        })

        test('breaks ties by username', async () => {
            await givenHours({sessionId: 'b', username: 'bob', hours: ['09:00']})
            await givenHours({sessionId: 'a', username: 'alice', hours: ['09:00']})

            const rows = await repository.topUsersRollup(FROM_TIME, TO_TIME, 1)

            assert.deepEqual(rows.map(({username}) => username), ['alice'])
        })

        test('leaves out hours outside the window', async () => {
            await givenRolledUpHour({sessionId: 'early', hour: new Date(FROM_TIME.getTime() - 3600_000)})
            await givenRolledUpHour({sessionId: 'later', hour: TO_TIME})

            assert.deepEqual(await repository.topUsersRollup(FROM_TIME, TO_TIME, 10), [])
        })

        const givenHours = async ({hours, ...over}) => {
            for (const hour of hours) {
                await givenRolledUpHour({...over, hour: at(hour)})
            }
        }
    })

    describe('busyWindowStats', () => {
        // `samples` counts the rows where cpu was actually measured — the coverage denominator the
        // busy verdict needs to tell "idle" from "not measured".
        test('aggregates each session over the window, counting only measured samples', async () => {
            await repository.insertSample(aSample({
                sampleTime: at('09:40'), cpuPct: 2, gpuPct: 1, netRxBytesPerS: 100, netTxBytesPerS: 50
            }))
            await repository.insertSample(aSample({
                sampleTime: at('09:41'), cpuPct: 4, gpuPct: 3, netRxBytesPerS: 300, netTxBytesPerS: 150
            }))
            await repository.insertSample(aSample({sampleTime: at('09:00'), cpuPct: 99}))
            await repository.insertSample(aSample({
                sessionId: ANOTHER_SESSION_ID, sampleTime: at('09:41'), cpuPct: null
            }))

            const stats = await repository.busyWindowStats([SESSION_ID, ANOTHER_SESSION_ID], at('09:35'))

            assert.deepEqual(
                stats.get(SESSION_ID),
                {samples: 2, cpuAvg: 3, gpuSamples: 2, gpuAvg: 2, netAvg: 300}
            )
            assert.equal(stats.get(ANOTHER_SESSION_ID).samples, 0)
        })

        test('reports nothing for no sessions at all', async () => {
            const stats = await repository.busyWindowStats([], NOW)

            assert.equal(stats.size, 0)
        })
    })

    describe('pruneSamples', () => {
        test('removes only the samples older than the retention it is given', async () => {
            await repository.insertSample(aSample({sampleTime: new Date('2026-06-01T00:00:00Z')}))
            await repository.insertSample(aSample({sampleTime: new Date('2026-07-31T00:00:00Z')}))

            const deleted = await repository.pruneSamples(30)

            const latest = await repository.latestForSessions([SESSION_ID])
            assert.equal(deleted, 1)
            assert.deepEqual(latest.get(SESSION_ID).sampleTime, new Date('2026-07-31T00:00:00Z'))
        })
    })

    describe('pruneHourly', () => {
        test('removes only the hours older than the retention it is given', async () => {
            await givenRolledUpHour({hour: new Date('2025-06-01T00:00:00Z')})
            await givenRolledUpHour({sessionId: 'recent', hour: at('09:00')})

            const deleted = await repository.pruneHourly(365)

            const rows = await storedHourlyRows()
            assert.equal(deleted, 1)
            assert.deepEqual(rows.map(({session_id}) => session_id), ['recent'])
        })
    })

    // Hours the rollup already completed and will never revisit: it only ever heals the last few hours,
    // so an hour from months ago cannot be produced through it.
    const givenRolledUpHour = async over => {
        const row = {
            sessionId: 'h1', username: USERNAME, instanceType: INSTANCE_TYPE, sampleCount: 60,
            cpuAvg: 10, cpuMax: 50, ramAvg: 20, ramMax: 40,
            gpuAvg: null, gpuMax: null, gpuRamMax: null, netAvg: 1000, ...over,
        }
        await testDb.query(
            `INSERT INTO instance_usage_hourly(session_id, username, instance_type, hour, sample_count,
                cpu_avg, cpu_max, ram_avg, ram_max, gpu_avg, gpu_max, gpu_ram_max, net_avg_bytes_per_s)
                VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [row.sessionId, row.username, row.instanceType, row.hour, row.sampleCount,
                row.cpuAvg, row.cpuMax, row.ramAvg, row.ramMax, row.gpuAvg, row.gpuMax,
                row.gpuRamMax, row.netAvg]
        )
    }

    // The rollup writes columns no read returns whole — the counts and maxima the admin report is built
    // from — so they are read back directly.
    const storedHourlyRows = async () => {
        const {rows} = await testDb.query('SELECT * FROM instance_usage_hourly ORDER BY hour')
        return rows
    }

    const gpuSample = (over = {}) =>
        aSample({sessionId: GPU_SESSION_ID, instanceType: GPU_INSTANCE_TYPE, ...over})

    const aSample = (over = {}) => ({
        sessionId: SESSION_ID, username: USERNAME, instanceType: INSTANCE_TYPE,
        sampleTime: at('09:10'),
        cpuPct: 12.34, ramBytes: 1024, ramPct: 50, gpuPct: null, gpuRamBytes: null,
        netRxBytesPerS: 100, netTxBytesPerS: 200, ...over,
    })

    const at = hourMinute => new Date(`2026-08-01T${hourMinute}:00Z`)

    // 2026-08-01T10:05:00Z — the rollup's two-hour heal window then covers 08:00 and 09:00.
    const NOW = new Date('2026-08-01T10:05:00Z')
    const FROM_TIME = new Date('2026-07-02T00:00:00Z')
    const TO_TIME = new Date('2026-08-01T10:00:00Z')
    const SESSION_ID = 's1'
    const GPU_SESSION_ID = 'g1'
    const ANOTHER_SESSION_ID = 's2'
    const USERNAME = 'alice'
    const ANOTHER_USERNAME = 'bob'
    const INSTANCE_TYPE = 'T3aSmall'
    const GPU_INSTANCE_TYPE = 'G5Xlarge'
    const SIXTEEN_CORE_TYPE = 'M6a4xlarge'
    const CPU_COUNT_BY_TYPE = {[INSTANCE_TYPE]: 2, [GPU_INSTANCE_TYPE]: 4, [SIXTEEN_CORE_TYPE]: 16}
    const GIB = 2 ** 30

    const MIGRATIONS_PATH = join(dirName(import.meta.url), '../../migrations')
})
