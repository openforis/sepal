// The fitting calculation — what a session needs, and the cheapest catalog type that covers it.
//
// One calculation serves both the advice on a running session and the hint in the instance picker,
// so the two can never contradict each other. It is deliberately conservative: a suggestion that
// later breaks a user's work costs more trust than any saving buys.
//
// - Cores: the 95th percentile over the minutes in which something was running, so idle time never
//   pulls the need below the bursts a session actually runs.
// - RAM: the peak, since running out of it kills the work.
// - GPU: used once it has been busy for a few minutes; unknown without GPU readings.
// - Speed: cores are compared at the current type's per-core speed, never fitted to slower ones.

import {CORES_EDGES, percentileEdge} from './usageBuckets.js'

export const DEFAULT_REQUIREMENTS = {minCpuCount: 0, minRamGiB: 0, minGpuCount: 0}

const HEADROOM = 1.25
const CORES_PERCENTILE = 0.95
const MIN_CORES = 0.1
const COVERAGE = 0.8
const GPU_USED_MINUTES = 5
const IDLE_ACTIVE_SHARE = 0.05
const NEVER_USED_RAM_GIB = 0.1
// t3a's sustained baseline is 20% of each of its two vCPUs; above that it runs on burst credits.
const BURSTABLE_TYPE_IDS = ['T3aSmall', 'T3aMedium']
const BURSTABLE_MAX_CORES = 0.4

export const sessionNeeds = (usage, instanceType) => {
    if (!usage.coresHist) {
        return null
    }
    if (instanceType.gpuCount > 0 && usage.gpuSamples < COVERAGE * usage.minutes) {
        return null
    }
    const peakCores = percentileEdge(usage.coresHist, CORES_EDGES, CORES_PERCENTILE, {skipFirst: true}) ?? MIN_CORES
    return {
        cores: peakCores * HEADROOM,
        ramGiB: usage.peakRamGiB * HEADROOM,
        gpuUsed: usage.gpuActiveMinutes >= GPU_USED_MINUTES,
        peakCores,
        peakRamGiB: usage.peakRamGiB,
    }
}

export const mergeNeeds = needsList => ({
    cores: Math.max(...needsList.map(({cores}) => cores)),
    ramGiB: Math.max(...needsList.map(({ramGiB}) => ramGiB)),
    gpuUsed: needsList.some(({gpuUsed}) => gpuUsed),
    peakCores: Math.max(...needsList.map(({peakCores}) => peakCores)),
    peakRamGiB: Math.max(...needsList.map(({peakRamGiB}) => peakRamGiB)),
})

export const fitInstanceType = ({needs, current, catalog, requirements = DEFAULT_REQUIREMENTS}) => {
    const fit = catalog
        .filter(type => type.tag)
        .filter(type => (type.ssdGB > 0) === (current.ssdGB > 0))
        .filter(type => gpuFits(type, needs, current, requirements))
        .filter(type => !BURSTABLE_TYPE_IDS.includes(type.id) || needs.cores <= BURSTABLE_MAX_CORES)
        .filter(type => type.cpuCount >= Math.max(needs.cores * slowdown(current, type), requirements.minCpuCount))
        .filter(type => type.ramGiB >= Math.max(needs.ramGiB, requirements.minRamGiB))
        .reduce((cheapest, type) => !cheapest || type.hourlyCost < cheapest.hourlyCost ? type : cheapest, null)
    return fit && fit.hourlyCost < current.hourlyCost
        ? {type: fit, wasteRatePerHour: current.hourlyCost - fit.hourlyCost}
        : null
}

export const usagePattern = (usage, current) => {
    if (usage.activeMinutes === 0 && usage.peakRamGiB < NEVER_USED_RAM_GIB) {
        return 'neverUsed'
    }
    if (current.gpuCount > 0 && usage.gpuActiveMinutes < GPU_USED_MINUTES) {
        return 'gpuUnused'
    }
    if (usage.activeMinutes < IDLE_ACTIVE_SHARE * usage.minutes) {
        return 'idle'
    }
    return 'oversized'
}

// The cores need is measured in the current type's cores. A candidate whose cores are slower needs
// proportionally more of them to keep up, so a fast-core session is never fitted to slower cores for
// less money but longer runs. Faster candidate cores are not credited: the fit stays conservative.
// Burstable types are left out: their performance figure is the burst, and they are only ever offered
// for loads far below a core.
const slowdown = (current, type) =>
    BURSTABLE_TYPE_IDS.includes(type.id) || BURSTABLE_TYPE_IDS.includes(current.id)
        ? 1
        : Math.max(1, perCore(current) / perCore(type))

const perCore = ({performance, cpuCount}) => performance / cpuCount

// Per-GPU utilisation is not stored, so a used multi-GPU type is never fitted to fewer GPUs.
const gpuFits = (type, needs, current, requirements) => {
    if (needs.gpuUsed) {
        return type.gpuCount >= Math.max(current.gpuCount, requirements.minGpuCount, 1)
    }
    if (requirements.minGpuCount > 0) {
        return type.gpuCount >= requirements.minGpuCount
    }
    return type.gpuCount === 0
}
