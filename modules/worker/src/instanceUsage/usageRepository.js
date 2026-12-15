// pg returns numeric values (the numeric columns, AVG and SUM) as strings — toNumber() normalizes on
// the way out. Averages are rounded to six decimals over numeric(5,2) and four over bigint, the
// precision the usage API reports, and the hourly rollup stores from.

import {storedUsername} from '#sepal/username'

import {DAY_MS, HOUR_MS} from '../time.js'
import {ACTIVE_CORES, ACTIVE_GPU_PCT, ACTIVE_NET_BYTES_PER_S, CORES_EDGES, GPU_EDGES, RAM_EDGES_GIB} from './usageBuckets.js'

export class UsageRepository {
    #db
    #clock
    #cpuCountByType

    constructor(db, clock, {cpuCountByType = {}} = {}) {
        this.#db = db
        this.#clock = clock
        this.#cpuCountByType = cpuCountByType
    }

    insertSample(sample) {
        return this.#db.withConnection(async connection => {
            await connection.query(
                `INSERT INTO instance_usage_sample(session_id, username, instance_type, sample_time,
                    cpu_pct, ram_bytes, ram_pct, gpu_pct, gpu_ram_bytes, net_rx_bytes_per_s, net_tx_bytes_per_s)
                    VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                    sample.sessionId, storedUsername(sample.username), sample.instanceType, sample.sampleTime,
                    sample.cpuPct, sample.ramBytes, sample.ramPct, sample.gpuPct, sample.gpuRamBytes,
                    sample.netRxBytesPerS, sample.netTxBytesPerS,
                ]
            )
        })
    }

    latestForSessions(sessionIds) {
        if (!sessionIds || !sessionIds.length) {
            return Promise.resolve(new Map())
        }
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT s.session_id, s.sample_time, s.cpu_pct, s.ram_pct, s.gpu_pct,
                    s.net_rx_bytes_per_s + s.net_tx_bytes_per_s AS net_bytes_per_s
                    FROM instance_usage_sample s
                    JOIN (
                        SELECT session_id, MAX(sample_time) AS max_time
                        FROM instance_usage_sample
                        WHERE session_id = ANY($1)
                        GROUP BY session_id
                    ) m ON s.session_id = m.session_id AND s.sample_time = m.max_time`,
                [sessionIds]
            )
            return new Map(rows.map(row => [row.session_id, {
                cpuPct: toNumber(row.cpu_pct),
                ramPct: toNumber(row.ram_pct),
                gpuPct: toNumber(row.gpu_pct),
                netBytesPerS: toNumber(row.net_bytes_per_s),
                sampleTime: new Date(row.sample_time),
            }]))
        })
    }

    // One session's samples since fromTime, averaged into buckets of bucketSeconds counted from
    // fromTime, oldest first. Each bucket is timed by its newest sample, so the last point is the
    // latest reading rather than a bucket boundary still in the future.
    sessionHistory(sessionId, {fromTime, bucketSeconds}) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT MAX(sample_time) AS sample_time,
                    round(AVG(cpu_pct), 6) AS cpu_pct, round(AVG(ram_pct), 6) AS ram_pct,
                    round(AVG(gpu_pct), 6) AS gpu_pct,
                    round(AVG(gpu_ram_bytes)) AS gpu_ram_bytes,
                    round(AVG(net_rx_bytes_per_s + net_tx_bytes_per_s), 4) AS net_bytes_per_s
                    FROM instance_usage_sample
                    WHERE session_id = $1 AND sample_time >= $2
                    GROUP BY floor(extract(epoch FROM sample_time - $2::timestamptz) / $3::integer)
                    ORDER BY sample_time`,
                [sessionId, fromTime, bucketSeconds]
            )
            return rows.map(row => ({
                sampleTime: new Date(row.sample_time),
                cpuPct: toNumber(row.cpu_pct),
                ramPct: toNumber(row.ram_pct),
                gpuPct: toNumber(row.gpu_pct),
                gpuRamBytes: toNumber(row.gpu_ram_bytes),
                netBytesPerS: toNumber(row.net_bytes_per_s),
            }))
        })
    }

    // Re-running for an hour that already has rows overwrites them with the same aggregates, which
    // is what makes the heal window safe.
    rollupHours(hoursBack = 2) {
        return this.#db.withConnection(async connection => {
            const currentHourStart = Math.floor(this.#clock().getTime() / HOUR_MS) * HOUR_MS
            for (let i = hoursBack; i >= 1; i--) {
                await this.#rollupHour(connection, new Date(currentHourStart - i * HOUR_MS))
            }
        })
    }

    // Each session's readings since it became active, bucketed like the hourly rollup, as the
    // SessionUsage the fitting calculation reads (instanceFit.js).
    sessionUsages(sessions) {
        if (!sessions.length) {
            return Promise.resolve(new Map())
        }
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `WITH ${bucketedSamples(`EXISTS (
                    SELECT 1 FROM unnest($6::text[], $7::timestamptz[]) AS since(session_id, active_time)
                    WHERE since.session_id = sample.session_id AND sample.sample_time >= since.active_time)`)}
                SELECT session_id, instance_type, COUNT(*) AS minutes, COUNT(cpu_pct) AS samples,
                    COUNT(gpu_pct) AS gpu_samples, MAX(ram_gib) AS peak_ram_gib,
                    ${HISTOGRAM_COLUMNS}
                FROM bucketed
                GROUP BY session_id, instance_type`,
                [...this.#bucketParams(), sessions.map(({id}) => id), sessions.map(({activeTime}) => activeTime)]
            )
            return new Map(rows.map(row => [row.session_id, toSessionUsage(row)]))
        })
    }

    // A user's sessions since fromTime, from the hourly rollup, each with its histograms summed over
    // its hours. Hours without histograms (rolled up before they existed, samples since pruned) are
    // left out rather than read as idle. RAM comes back as the peak percentage: the caller knows the
    // type's size.
    recentSessionUsages(username, fromTime) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `WITH hours AS (
                    SELECT * FROM instance_usage_hourly
                    WHERE username = $1 AND hour >= $2 AND cores_hist IS NOT NULL
                )
                SELECT session_id, instance_type, SUM(sample_count) AS minutes, MAX(ram_max) AS ram_max_pct,
                    SUM(active_minutes) AS active_minutes, SUM(gpu_active_minutes) AS gpu_active_minutes,
                    MAX(hour) AS last_hour,
                    ${summedHistogram('cores_hist')} AS cores_hist,
                    (SELECT COALESCE(SUM(count), 0) FROM hours h, unnest(h.cores_hist) count
                        WHERE h.session_id = hours.session_id) AS samples,
                    (SELECT COALESCE(SUM(count), 0) FROM hours h, unnest(h.gpu_hist) count
                        WHERE h.session_id = hours.session_id) AS gpu_samples
                FROM hours
                GROUP BY session_id, instance_type
                ORDER BY last_hour DESC`,
                [username, fromTime]
            )
            return rows.map(row => ({
                sessionId: row.session_id,
                instanceType: row.instance_type,
                minutes: Number(row.minutes),
                samples: Number(row.samples),
                gpuSamples: Number(row.gpu_samples),
                coresHist: row.cores_hist.map(Number),
                ramMaxPct: toNumber(row.ram_max_pct),
                activeMinutes: Number(row.active_minutes),
                gpuActiveMinutes: Number(row.gpu_active_minutes),
                lastHour: new Date(row.last_hour),
            }))
        })
    }

    // Hours rolled up before the histograms existed (active_minutes is NULL) are rolled up again
    // while their samples are still kept. Hours whose samples are gone stay as they are.
    rollupMissingHistograms(retentionDays) {
        return this.#db.withConnection(async connection => {
            const cutoff = new Date(this.#clock().getTime() - retentionDays * DAY_MS)
            const {rows} = await connection.query(
                `SELECT DISTINCT h.hour FROM instance_usage_hourly h
                    WHERE h.active_minutes IS NULL AND h.hour >= $1
                      AND EXISTS (
                        SELECT 1 FROM instance_usage_sample s
                        WHERE s.session_id = h.session_id
                          AND s.sample_time >= h.hour AND s.sample_time < h.hour + interval '1 hour')
                    ORDER BY h.hour`,
                [cutoff]
            )
            for (const {hour} of rows) {
                await this.#rollupHour(connection, new Date(hour))
            }
            return rows.length
        })
    }

    #rollupHour(connection, hourStart) {
        const hourEnd = new Date(hourStart.getTime() + HOUR_MS)
        return connection.query(
            `WITH ${bucketedSamples('sample_time >= $6 AND sample_time < $7')}
            INSERT INTO instance_usage_hourly(session_id, username, instance_type, hour, sample_count,
                cpu_avg, cpu_max, ram_avg, ram_max, gpu_avg, gpu_max, gpu_ram_max, net_avg_bytes_per_s,
                cores_hist, ram_hist, gpu_hist, active_minutes, gpu_active_minutes)
            SELECT session_id, username, instance_type, $6::timestamptz, COUNT(*),
                round(AVG(cpu_pct), 6), MAX(cpu_pct), round(AVG(ram_pct), 6), MAX(ram_pct),
                round(AVG(gpu_pct), 6), MAX(gpu_pct), MAX(gpu_ram_bytes),
                round(AVG(net), 4),
                ${HISTOGRAM_COLUMNS}
            FROM bucketed
            GROUP BY session_id, username, instance_type
            ON CONFLICT (session_id, hour) DO UPDATE SET
                sample_count = EXCLUDED.sample_count,
                cpu_avg = EXCLUDED.cpu_avg, cpu_max = EXCLUDED.cpu_max,
                ram_avg = EXCLUDED.ram_avg, ram_max = EXCLUDED.ram_max,
                gpu_avg = EXCLUDED.gpu_avg, gpu_max = EXCLUDED.gpu_max,
                gpu_ram_max = EXCLUDED.gpu_ram_max,
                net_avg_bytes_per_s = EXCLUDED.net_avg_bytes_per_s,
                cores_hist = EXCLUDED.cores_hist, ram_hist = EXCLUDED.ram_hist, gpu_hist = EXCLUDED.gpu_hist,
                active_minutes = EXCLUDED.active_minutes, gpu_active_minutes = EXCLUDED.gpu_active_minutes`,
            [...this.#bucketParams(), hourStart, hourEnd]
        )
    }

    // $1-$5 of every bucketed query: the per-type core counts and the three edge arrays.
    #bucketParams() {
        const types = Object.keys(this.#cpuCountByType)
        return [types, types.map(type => this.#cpuCountByType[type]), CORES_EDGES, RAM_EDGES_GIB, GPU_EDGES]
    }

    pruneSamples(retentionDays) {
        return this.#db.withConnection(async connection => {
            const cutoff = new Date(this.#clock().getTime() - retentionDays * DAY_MS)
            const {rowCount} = await connection.query(
                'DELETE FROM instance_usage_sample WHERE sample_time < $1', [cutoff])
            return rowCount
        })
    }

    pruneHourly(retentionDays) {
        return this.#db.withConnection(async connection => {
            const cutoff = new Date(this.#clock().getTime() - retentionDays * DAY_MS)
            const {rowCount} = await connection.query(
                'DELETE FROM instance_usage_hourly WHERE hour < $1', [cutoff])
            return rowCount
        })
    }

    // `samples` counts rows where cpu_pct was measured — the coverage denominator. Coverage below
    // the floor is NOT a verdict: the caller treats it as busy for a bounded number of ticks
    // (busyVerdict.js), because under a deadline missing data would otherwise close a computing
    // instance.
    busyWindowStats(sessionIds, fromTime) {
        if (!sessionIds || !sessionIds.length) {
            return Promise.resolve(new Map())
        }
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT session_id,
                    COUNT(cpu_pct) AS samples,
                    round(AVG(cpu_pct), 6) AS cpu_avg,
                    COUNT(gpu_pct) AS gpu_samples,
                    round(AVG(gpu_pct), 6) AS gpu_avg,
                    round(AVG(COALESCE(net_rx_bytes_per_s, 0) + COALESCE(net_tx_bytes_per_s, 0)), 4) AS net_avg
                    FROM instance_usage_sample
                    WHERE session_id = ANY($1) AND sample_time >= $2
                    GROUP BY session_id`,
                [sessionIds, fromTime]
            )
            return new Map(rows.map(row => [row.session_id, {
                samples: Number(row.samples),
                cpuAvg: toNumber(row.cpu_avg),
                gpuSamples: Number(row.gpu_samples),
                gpuAvg: toNumber(row.gpu_avg),
                netAvg: toNumber(row.net_avg),
            }]))
        })
    }

    // Per-metric weighted sums with per-metric denominators: a metric's weight counts only the
    // sample_counts of rows where that metric was measured, which is what keeps GPU averages
    // weighted over GPU-instance hours alone. A null username rolls up every user.
    userUsageRollup(username, fromTime, toTime) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT instance_type, ${ROLLUP_COLUMNS}
                    FROM instance_usage_hourly
                    WHERE ${username == null ? 'hour >= $1 AND hour < $2' : 'username = $1 AND hour >= $2 AND hour < $3'}
                    GROUP BY instance_type
                    ORDER BY hours DESC`,
                username == null ? [fromTime, toTime] : [username, fromTime, toTime]
            )
            return rows.map(toRollup)
        })
    }

    // The same rollup per user, keeping each type's `limit` users with the most hours.
    topUsersRollup(fromTime, toTime, limit) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT * FROM (
                    SELECT instance_type, username, ${ROLLUP_COLUMNS},
                        ROW_NUMBER() OVER (PARTITION BY instance_type ORDER BY COUNT(*) DESC, username) AS rank
                        FROM instance_usage_hourly
                        WHERE hour >= $1 AND hour < $2
                        GROUP BY instance_type, username
                ) ranked
                    WHERE rank <= $3
                    ORDER BY instance_type, rank`,
                [fromTime, toTime, limit]
            )
            return rows.map(row => ({username: row.username, ...toRollup(row)}))
        })
    }
}

// The samples matching `where`, each with its absolute cores, RAM GiB and network rate and the
// histogram slot of each metric. A type missing from the core counts has no cores and no cores slot.
const bucketedSamples = where => `bucketed AS (
    SELECT measured.*,
        CASE WHEN cores IS NOT NULL THEN (SELECT count(*) FROM unnest($3::numeric[]) e WHERE cores > e) END AS cores_slot,
        CASE WHEN ram_gib IS NOT NULL THEN (SELECT count(*) FROM unnest($4::numeric[]) e WHERE ram_gib > e) END AS ram_slot,
        CASE WHEN gpu_pct IS NOT NULL THEN (SELECT count(*) FROM unnest($5::numeric[]) e WHERE gpu_pct > e) END AS gpu_slot
    FROM (
        SELECT sample.*,
            sample.cpu_pct * counts.cpu_count / 100 AS cores,
            sample.ram_bytes / 1073741824.0 AS ram_gib,
            COALESCE(sample.net_rx_bytes_per_s, 0) + COALESCE(sample.net_tx_bytes_per_s, 0) AS net
        FROM instance_usage_sample sample
        LEFT JOIN unnest($1::text[], $2::numeric[]) AS counts(instance_type, cpu_count)
            ON counts.instance_type = sample.instance_type
        WHERE ${where}
    ) measured
)`

// One count per slot, spelled out: the slot numbers are literals generated from the edge arrays,
// which keeps each histogram a plain aggregate of the GROUP BY. A histogram nothing was measured
// for is NULL rather than all zeros.
const histogram = (slot, edges) =>
    `CASE WHEN COUNT(${slot}) > 0 THEN ARRAY[${
        Array.from({length: edges.length + 1}, (_, i) => `COUNT(*) FILTER (WHERE ${slot} = ${i})`).join(', ')
    }]::integer[] END`

// The slot-by-slot sum of one session's histograms over the `hours` CTE.
const summedHistogram = column => `(
    SELECT array_agg(total ORDER BY slot) FROM (
        SELECT slot, SUM(count) AS total
        FROM hours h, unnest(h.${column}) WITH ORDINALITY AS u(count, slot)
        WHERE h.session_id = hours.session_id
        GROUP BY slot
    ) summed
)`

const HISTOGRAM_COLUMNS = `${histogram('cores_slot', CORES_EDGES)} AS cores_hist,
    ${histogram('ram_slot', RAM_EDGES_GIB)} AS ram_hist,
    ${histogram('gpu_slot', GPU_EDGES)} AS gpu_hist,
    COUNT(*) FILTER (WHERE cores >= ${ACTIVE_CORES} OR net >= ${ACTIVE_NET_BYTES_PER_S} OR gpu_pct >= ${ACTIVE_GPU_PCT}) AS active_minutes,
    COUNT(*) FILTER (WHERE gpu_pct >= ${ACTIVE_GPU_PCT}) AS gpu_active_minutes`

const ROLLUP_COLUMNS = `COUNT(*) AS hours,
    SUM(CASE WHEN cpu_avg IS NOT NULL THEN sample_count END) AS cpu_weight,
    SUM(cpu_avg * sample_count) AS cpu_sum,
    MAX(cpu_max) AS cpu_max,
    SUM(CASE WHEN ram_avg IS NOT NULL THEN sample_count END) AS ram_weight,
    SUM(ram_avg * sample_count) AS ram_sum,
    MAX(ram_max) AS ram_max,
    SUM(CASE WHEN gpu_avg IS NOT NULL THEN sample_count END) AS gpu_weight,
    SUM(gpu_avg * sample_count) AS gpu_sum,
    MAX(gpu_max) AS gpu_max,
    SUM(CASE WHEN net_avg_bytes_per_s IS NOT NULL THEN sample_count END) AS net_weight,
    SUM(net_avg_bytes_per_s * sample_count) AS net_sum`

const toRollup = row => ({
    instanceType: row.instance_type,
    hours: Number(row.hours),
    cpuWeight: Number(row.cpu_weight ?? 0), cpuSum: Number(row.cpu_sum ?? 0), cpuMax: toNumber(row.cpu_max),
    ramWeight: Number(row.ram_weight ?? 0), ramSum: Number(row.ram_sum ?? 0), ramMax: toNumber(row.ram_max),
    gpuWeight: Number(row.gpu_weight ?? 0), gpuSum: Number(row.gpu_sum ?? 0), gpuMax: toNumber(row.gpu_max),
    netWeight: Number(row.net_weight ?? 0), netSum: Number(row.net_sum ?? 0),
})

const toSessionUsage = row => ({
    instanceType: row.instance_type,
    minutes: Number(row.minutes),
    samples: Number(row.samples),
    gpuSamples: Number(row.gpu_samples),
    coresHist: row.cores_hist,
    peakRamGiB: toNumber(row.peak_ram_gib) ?? 0,
    activeMinutes: Number(row.active_minutes),
    gpuActiveMinutes: Number(row.gpu_active_minutes),
})

const toNumber = value => value == null ? null : Number(value)
