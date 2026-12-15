// Calibration replay for the usage advice (docs/superpowers/specs/2026-12-15-instance-usage-advice-design.md §6).
//
// Replays the stored minute readings through the same verdict the AdviseSessions job runs
// (judgeUsage), one 5-minute tick at a time, and reports for each instance type how many sessions
// would have been advised, how soon, how much waste the advice covered, and how often it was
// FALSE: the session later needed more than the type it was told to use, either more RAM than the
// type has, or more cores than it has averaged over a 5-minute window.
//
// Not part of the image. Run it inside the worker container, which has the database settings:
//   docker exec worker sh -c 'cd /usr/local/src/sepal/modules/worker && \
//       node script/replayUsageAdvice.js --threshold 1 --min-observation 20'

import {parseArgs} from 'node:util'

import {createDb, createPool} from '#sepal/db/postgres'

import {INSTANCE_TYPES} from '../src/hostingService/instanceTypes.js'
import {judgeUsage} from '../src/instanceUsage/adviseSessions.js'
import {
    ACTIVE_CORES, ACTIVE_GPU_PCT, ACTIVE_NET_BYTES_PER_S, bucketIndex, CORES_EDGES
} from '../src/instanceUsage/usageBuckets.js'

const TICK_MINUTES = 5
const MINUTE_MS = 60_000

const main = async () => {
    const {values} = parseArgs({
        options: {
            'threshold': {type: 'string', default: '1'},
            'min-observation': {type: 'string', default: '20'},
        }
    })
    const policy = {wasteThresholdUsd: Number(values.threshold), minObservationMinutes: Number(values['min-observation'])}
    const instanceTypeById = Object.fromEntries(INSTANCE_TYPES.map(type => [type.id, type]))
    const db = createDb(await createPool('worker'))
    const sessions = await readSessions(db)
    const outcomes = sessions
        .filter(({instanceType}) => instanceTypeById[instanceType])
        .map(session => replay(session, instanceTypeById[session.instanceType], policy))
    report(outcomes, policy)
    process.exit(0)
}

const readSessions = db => db.withConnection(async connection => {
    const {rows} = await connection.query(
        `SELECT s.session_id, s.instance_type, s.sample_time, s.cpu_pct, s.ram_bytes, s.gpu_pct,
            COALESCE(s.net_rx_bytes_per_s, 0) + COALESCE(s.net_tx_bytes_per_s, 0) AS net,
            COALESCE(w.active_time, w.creation_time) AS active_time
        FROM instance_usage_sample s JOIN worker_session w ON w.id = s.session_id
        ORDER BY s.session_id, s.sample_time`
    )
    const sessions = new Map()
    for (const row of rows) {
        if (!sessions.has(row.session_id)) {
            sessions.set(row.session_id, {
                id: row.session_id, instanceType: row.instance_type, activeTime: new Date(row.active_time), readings: [],
            })
        }
        sessions.get(row.session_id).readings.push({
            time: new Date(row.sample_time),
            cpuPct: row.cpu_pct == null ? null : Number(row.cpu_pct),
            ramGiB: row.ram_bytes == null ? null : Number(row.ram_bytes) / 2 ** 30,
            gpuPct: row.gpu_pct == null ? null : Number(row.gpu_pct),
            net: Number(row.net),
        })
    }
    return [...sessions.values()]
})

// The session's usage is accumulated reading by reading, and judged at every tick, exactly as the
// job would have seen it then.
const replay = (session, instanceType, policy) => {
    const usage = emptyUsage(instanceType)
    const start = session.readings[0].time.getTime()
    let next = 0
    for (let tick = start + TICK_MINUTES * MINUTE_MS; next < session.readings.length; tick += TICK_MINUTES * MINUTE_MS) {
        while (next < session.readings.length && session.readings[next].time.getTime() <= tick) {
            add(usage, session.readings[next++], instanceType)
        }
        const minutesActive = (tick - session.activeTime.getTime()) / MINUTE_MS
        const judgment = judgeUsage({usage, instanceType, minutesActive, policy, catalog: INSTANCE_TYPES})
        if (judgment.fit && judgment.waste >= policy.wasteThresholdUsd) {
            const rest = session.readings.slice(next)
            return {
                session, instanceType, advised: true, pattern: judgment.pattern, suggested: judgment.fit.type,
                minutesToAdvice: (tick - start) / MINUTE_MS,
                wasteCovered: rest.length / 60 * judgment.fit.wasteRatePerHour,
                falseAdvice: exceeds(rest, judgment.fit.type, instanceType),
            }
        }
    }
    return {session, instanceType, advised: false}
}

const emptyUsage = instanceType => ({
    instanceType: instanceType.id, minutes: 0, samples: 0, gpuSamples: 0,
    coresHist: new Array(CORES_EDGES.length + 1).fill(0), peakRamGiB: 0, activeMinutes: 0, gpuActiveMinutes: 0,
})

const add = (usage, reading, instanceType) => {
    const cores = reading.cpuPct == null ? null : reading.cpuPct * instanceType.cpuCount / 100
    usage.minutes++
    if (cores != null) {
        usage.samples++
        usage.coresHist[bucketIndex(cores, CORES_EDGES)]++
    }
    if (reading.gpuPct != null) {
        usage.gpuSamples++
    }
    usage.peakRamGiB = Math.max(usage.peakRamGiB, reading.ramGiB ?? 0)
    if (cores >= ACTIVE_CORES || reading.net >= ACTIVE_NET_BYTES_PER_S || reading.gpuPct >= ACTIVE_GPU_PCT) {
        usage.activeMinutes++
    }
    if (reading.gpuPct >= ACTIVE_GPU_PCT) {
        usage.gpuActiveMinutes++
    }
}

// More RAM than the suggested type has at any minute, more work averaged over any 5-minute window
// than it can do, or GPU use on a suggestion without a GPU.
const exceeds = (readings, suggested, instanceType) => {
    const ramExceeded = readings.some(({ramGiB}) => ramGiB > suggested.ramGiB)
    const gpuExceeded = suggested.gpuCount === 0 && readings.some(({gpuPct}) => gpuPct >= ACTIVE_GPU_PCT)
    const coresExceeded = readings.some((_, i) => {
        const window = readings.slice(i, i + TICK_MINUTES).filter(({cpuPct}) => cpuPct != null)
        const avgCores = window.reduce((sum, {cpuPct}) => sum + cpuPct * instanceType.cpuCount / 100, 0) / (window.length || 1)
        return window.length === TICK_MINUTES && avgCores > capacity(suggested, instanceType)
    })
    return ramExceeded ? 'ram' : coresExceeded ? 'cores' : gpuExceeded ? 'gpu' : null
}

// What the suggested type can do, in cores of the session's own type: its core count, scaled by how
// fast its cores are against the session's. A burstable type sustains 20% of each of its two cores.
const capacity = (suggested, instanceType) =>
    BURSTABLE_TYPE_IDS.includes(suggested.id)
        ? 0.4
        : suggested.cpuCount * Math.min(1, (suggested.performance / suggested.cpuCount) / (instanceType.performance / instanceType.cpuCount))

const BURSTABLE_TYPE_IDS = ['T3aSmall', 'T3aMedium']

const report = (outcomes, policy) => {
    const advised = outcomes.filter(({advised}) => advised)
    console.info(`Usage advice replay: threshold $${policy.wasteThresholdUsd}, minimum observation ${policy.minObservationMinutes} min`)
    console.info(`${outcomes.length} sessions replayed, ${advised.length} would have been advised\n`)
    const rows = Object.entries(Object.groupBy(advised, ({instanceType}) => instanceType.id))
        .map(([type, group]) => ({
            type,
            advised: group.length,
            ofSessions: outcomes.filter(({instanceType}) => instanceType.id === type).length,
            medianMinutes: median(group.map(({minutesToAdvice}) => minutesToAdvice)),
            wasteCovered: sum(group.map(({wasteCovered}) => wasteCovered)),
            falseAdvice: group.filter(({falseAdvice}) => falseAdvice).length,
            suggestions: [...new Set(group.map(({suggested}) => suggested.tag))].join(','),
        }))
        .sort((a, b) => b.wasteCovered - a.wasteCovered)
    // eslint-disable-next-line no-console -- a report printed for a person at a terminal
    console.table(rows.map(row => ({...row, wasteCovered: `$${row.wasteCovered.toFixed(2)}`})))
    console.info('\nBy pattern:')
    // eslint-disable-next-line no-console -- a report printed for a person at a terminal
    console.table(Object.entries(Object.groupBy(advised, ({pattern}) => pattern)).map(([pattern, group]) => ({
        pattern,
        advised: group.length,
        wasteCovered: `$${sum(group.map(({wasteCovered}) => wasteCovered)).toFixed(2)}`,
        falseAdvice: group.filter(({falseAdvice}) => falseAdvice).length,
    })))
    const falseOnes = advised.filter(({falseAdvice}) => falseAdvice)
    console.info(`\nTotal waste covered: $${sum(advised.map(({wasteCovered}) => wasteCovered)).toFixed(2)}`)
    console.info(`False advice: ${falseOnes.length} of ${advised.length}`)
    falseOnes.forEach(({session, instanceType, suggested, falseAdvice, pattern}) =>
        console.info(`  ${session.id} ${instanceType.id} → ${suggested.id} (${pattern}): later needed more ${falseAdvice}`))
}

const median = values => {
    const sorted = values.toSorted((a, b) => a - b)
    return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null
}

const sum = values => values.reduce((total, value) => total + value, 0)

main().catch(error => {
    console.error(error)
    process.exit(1)
})
