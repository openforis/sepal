// AdviseSessions — tells a user, once per session, that a running session would fit a cheaper type
// (docs/superpowers/specs/2026-12-15-instance-usage-advice-design.md §3).
//
//   accumulated waste ≥ threshold    advice_state NONE → NOTIFIED; event → in-app notification
//   T+emailMinutes, still wasting     NOTIFIED → EMAILED, with one email
//   T+emailMinutes, grown into type   NOTIFIED → RESOLVED, no email
//
// A session is judged over everything it has done since it became active, never a recent window,
// so one that did real work and has since gone quiet fits its type and is left to session expiry.
// Waste is measured in dollars, which is what makes the cost of a type decide how soon it is
// flagged: an idle x128 within minutes, an oversized m4 after hours, a t1 never.
//
// Missing evidence never becomes a verdict: too few minutes, readings that do not cover the
// session's time, or a GPU type without GPU readings leave the session unjudged this run.
//
// log mode counts what notify would do, for calibration, and changes nothing. Every transition in
// notify mode is a compare-and-set guarded on what the job observed, as in expireSessions.js.

import {getLogger} from '#sepal/log'

import {instanceName} from '../instanceName.js'
import {sessionTag} from '../tag.js'
import {DAY_MS, MINUTE_MS} from '../time.js'
import {AdviceState, NotificationState, State} from '../workerSession/workerSession.js'
import {fitInstanceType, sessionNeeds, usagePattern} from './instanceFit.js'

const log = getLogger('worker/usageAdvice')

const COVERAGE = 0.8
const WORKDAY_HOURS = 8

export const adviseSessions = async deps => {
    if (deps.policy.mode === 'off') {
        return
    }
    await raiseAdvice(deps)
    if (deps.policy.mode === 'notify') {
        await emailDueAdvice(deps)
    }
}

// judgeUsage — the verdict on one session's usage so far: {known: false} when the evidence does not
// allow one, else {known: true, fit, needs, pattern, waste}, fit being null when nothing cheaper
// fits. Shared with the calibration replay (script/replayUsageAdvice.js), so what the replay measures
// is what the job decides.
export const judgeUsage = ({usage, instanceType, minutesActive, policy, catalog}) => {
    if (!usage || usage.minutes < policy.minObservationMinutes || usage.samples < COVERAGE * minutesActive) {
        return {known: false}
    }
    const needs = sessionNeeds(usage, instanceType)
    if (!needs) {
        return {known: false}
    }
    const fit = fitInstanceType({needs, current: instanceType, catalog})
    return {
        known: true,
        fit,
        needs,
        pattern: usagePattern(usage, instanceType),
        waste: fit ? usage.minutes / 60 * fit.wasteRatePerHour : 0,
    }
}

const raiseAdvice = async deps => {
    const {sessionRepo, instanceTypeById, policy, metrics} = deps
    const sessions = (await sessionRepo.sessions([State.ACTIVE]))
        .filter(session => instanceTypeById[session.instanceType] && session.activeTime)
    const judgments = await judgeSessions(sessions, deps)
    metrics.setWasteRates(wasteRatesByType(judgments))
    for (const {session, judgment} of judgments) {
        if (judgment.fit && judgment.waste >= policy.wasteThresholdUsd && isAdvisable(session, deps)) {
            try {
                await advise(session, judgment, deps)
            } catch (error) {
                log.error(`Usage advice failed for ${sessionTag(session)}`, error)
            }
        }
    }
}

const isAdvisable = (session, {policy, loggedSessionIds}) =>
    session.adviceState === AdviceState.NONE
    && session.notificationState === NotificationState.NONE
    && !(policy.mode === 'log' && loggedSessionIds.has(session.id))

const advise = async (session, judgment, {sessionRepo, instanceTypeById, policy, metrics, loggedSessionIds, emitSessionUsageAdvice}) => {
    const instanceType = instanceTypeById[session.instanceType]
    const labels = {pattern: judgment.pattern, mode: policy.mode, instanceType: session.instanceType}
    if (policy.mode === 'log') {
        loggedSessionIds.add(session.id)
        metrics.advised(labels)
        log.info(`${sessionTag(session)} (${session.instanceType}) would be advised ${judgment.fit.type.id}`
            + ` (${judgment.pattern}, $${judgment.waste.toFixed(2)} wasted)`)
        return
    }
    if (await sessionRepo.notifyAdvice(session.id, judgment.fit.type.id)) {
        metrics.advised(labels)
        log.info(`${sessionTag(session)} (${session.instanceType}) advised ${judgment.fit.type.id}`
            + ` (${judgment.pattern}, $${judgment.waste.toFixed(2)} wasted)`)
        emitSessionUsageAdvice(advicePayload(session, instanceType, judgment))
    }
}

const emailDueAdvice = async deps => {
    const {sessionRepo, instanceTypeById, policy, clock, sendEmail, homeUrl, emitSessionChanged} = deps
    const due = (await sessionRepo.adviceDueForEmail(new Date(clock().getTime() - policy.emailMinutes * MINUTE_MS)))
        .filter(session => instanceTypeById[session.instanceType] && session.activeTime)
        .filter(session => session.notificationState === NotificationState.NONE)
    for (const {session, judgment} of await judgeSessions(due, deps)) {
        try {
            if (!judgment.known) {
                continue
            }
            if (!judgment.fit) {
                if (await sessionRepo.resolveAdvice(session.id, session.adviceTime)) {
                    log.info(`${sessionTag(session)} grew into ${session.instanceType} - advice resolved`)
                    emitSessionChanged({username: session.username})
                }
                continue
            }
            // The state advances regardless of the send result: a failing address must not turn
            // the job into a retry loop.
            if (await sessionRepo.markAdviceEmailed(session.id, session.adviceTime, judgment.fit.type.id)) {
                sendEmail({
                    username: session.username,
                    ...adviceEmail(session, instanceTypeById[session.instanceType], judgment, homeUrl),
                })
            }
        } catch (error) {
            log.error(`Usage advice email failed for ${sessionTag(session)}`, error)
        }
    }
}

// judgeSessions — [{session, judgment}], judgment being {known: false} when the evidence does not
// allow a verdict, else {known: true, fit, needs, pattern, waste} with fit null when nothing
// cheaper fits.
const judgeSessions = async (sessions, {usageRepo, instanceTypeById, catalog, policy, clock, sampleRetentionDays}) => {
    if (!sessions.length) {
        return []
    }
    const usages = await usageRepo.sessionUsages(
        sessions.map(({id, instanceType, activeTime}) => ({id, instanceType, activeTime}))
    )
    const maxObservedMinutes = sampleRetentionDays * DAY_MS / MINUTE_MS
    return sessions.map(session => {
        const minutesActive = Math.min((clock().getTime() - session.activeTime.getTime()) / MINUTE_MS, maxObservedMinutes)
        const judgment = judgeUsage({
            usage: usages.get(session.id), instanceType: instanceTypeById[session.instanceType], minutesActive, policy, catalog,
        })
        return {session, judgment}
    })
}

const wasteRatesByType = judgments => {
    const rates = new Map()
    judgments
        .filter(({judgment}) => judgment.fit)
        .forEach(({session, judgment}) => {
            rates.set(session.instanceType, (rates.get(session.instanceType) ?? 0) + judgment.fit.wasteRatePerHour)
        })
    return rates
}

const advicePayload = (session, instanceType, {fit, needs, pattern}) => ({
    username: session.username,
    sessionId: session.id,
    name: instanceName(session.id),
    typeName: typeName(instanceType),
    suggestedType: fit.type.id,
    suggestedTypeName: typeName(fit.type),
    pattern,
    peakCores: needs.peakCores,
    peakRamGiB: round1(needs.peakRamGiB),
    currentHourlyCost: instanceType.hourlyCost,
    suggestedHourlyCost: fit.type.hourlyCost,
    wasteRatePerHour: fit.wasteRatePerHour,
})

const adviceEmail = (session, instanceType, {fit, needs, pattern}, homeUrl) => {
    const instance = `Session <b>${instanceName(session.id)}</b> (${typeName(instanceType)}, ${dollars(instanceType.hourlyCost)}/h)`
    return {
        subject: 'Your SEPAL session could cost less',
        content: `
            ${patternSentence(pattern, instance, needs)}
            <br><br>
            <b>${typeName(fit.type)}</b> (${fit.type.description}) would fit at ${dollars(fit.type.hourlyCost)}/h
            instead of ${dollars(instanceType.hourlyCost)}/h, saving about
            ${dollars(fit.wasteRatePerHour * WORKDAY_HOURS)} per 8-hour day.
            <br><br>
            Switching means starting a new session, so save your work first.
            ${homeUrl ? `Open <a href="${homeUrl}">SEPAL</a> and go to Usage to start one.` : 'Open SEPAL and go to Usage to start one.'}
            <br><br>
            Your files are untouched either way: everything in your home directory is preserved.
        `,
    }
}

const patternSentence = (pattern, instance, needs) => {
    switch (pattern) {
        case 'neverUsed':
            return `Nothing has run on ${lowerFirst(instance)} since it started.`
        case 'gpuUnused':
            return `The GPU on ${lowerFirst(instance)} has not been used since it started.`
        case 'idle':
            return `${instance} has been mostly idle since it started.`
        default:
            return `${instance} has needed at most ${needs.peakCores} cores and ${round1(needs.peakRamGiB)} GB since it started.`
    }
}

const typeName = instanceType => instanceType.tag ?? instanceType.name

const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1)

const dollars = amount => `$${amount.toFixed(2)}`

const round1 = value => Math.round(value * 10) / 10
