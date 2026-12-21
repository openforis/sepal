// InstanceTypeAdvice — the instance picker's hint: for each type the user ran recently, the cheaper
// type their last sessions on it would have fitted (instanceUsage/instanceFit.js, the same
// calculation the running-session advice uses, so the two never disagree).
//
// Conservative on purpose: the largest need among the last few sessions wins, so one heavy job
// blocks the hint, and a saving too small to matter is not worth a user's attention. Nothing is
// returned unless the advice is switched on to notify.

import {DEFAULT_REQUIREMENTS, fitInstanceType, mergeNeeds, sessionNeeds} from '../../instanceUsage/instanceFit.js'
import {DAY_MS} from '../../time.js'

const HISTORY_DAYS = 60
const LAST_SESSIONS = 5
const MIN_SESSIONS = 3
const MIN_SESSION_MINUTES = 30

export const instanceTypeAdvice = async ({username, requirements = DEFAULT_REQUIREMENTS}, {usageRepo, catalog, policy, clock}) => {
    if (policy.mode !== 'notify') {
        return {advice: []}
    }
    const usages = await usageRepo.recentSessionUsages(username, new Date(clock().getTime() - HISTORY_DAYS * DAY_MS))
    const instanceTypeById = Object.fromEntries(catalog.map(type => [type.id, type]))
    const advice = Object.entries(Object.groupBy(usages, ({instanceType}) => instanceType))
        .filter(([instanceTypeId]) => instanceTypeById[instanceTypeId])
        .map(([instanceTypeId, sessionUsages]) =>
            adviceForType(instanceTypeById[instanceTypeId], sessionUsages, {catalog, requirements}))
        .filter(advice => advice && advice.wasteRatePerHour >= policy.pickerMinSavingUsdPerHour)
    return {advice}
}

const adviceForType = (instanceType, sessionUsages, {catalog, requirements}) => {
    const recent = sessionUsages
        .filter(({minutes}) => minutes >= MIN_SESSION_MINUTES)
        .toSorted((a, b) => b.lastHour - a.lastHour)
        .slice(0, LAST_SESSIONS)
    if (recent.length < MIN_SESSIONS) {
        return null
    }
    const needsList = recent.map(usage =>
        sessionNeeds({...usage, peakRamGiB: (usage.ramMaxPct ?? 0) / 100 * instanceType.ramGiB}, instanceType))
    if (needsList.includes(null)) {
        return null
    }
    const needs = mergeNeeds(needsList)
    const fit = fitInstanceType({needs, current: instanceType, catalog, requirements})
    return fit && {
        instanceType: instanceType.id,
        suggestedType: fit.type.id,
        sessions: recent.length,
        peakCores: needs.peakCores,
        peakRamGiB: Math.round(needs.peakRamGiB * 10) / 10,
        gpuUsed: needs.gpuUsed,
        wasteRatePerHour: fit.wasteRatePerHour,
    }
}
