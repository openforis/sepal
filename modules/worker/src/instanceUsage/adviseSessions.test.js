import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {INSTANCE_TYPES} from '../hostingService/instanceTypes.js'
import {AdviceState, createWorkerSession, NotificationState, State} from '../workerSession/workerSession.js'
import {adviseSessions} from './adviseSessions.js'
import {bucketIndex, CORES_EDGES} from './usageBuckets.js'

// The job tells a user once, in their own money, that a running session would fit a cheaper type,
// and emails them if the notice goes unanswered. Everything it decides is observed through what the
// repositories recorded, the events it emitted and the mail it sent.

describe('adviseSessions', () => {
    describe('raising advice', () => {
        test('advises an idle x128 once 20 minutes are observed', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'X2idn32xlarge', minutesActive: 20}, aUsage({minutes: 20, peakRamGiB: 0.05}))

            await world.run()
            await world.run()

            assert.equal(world.events.length, 1)
            assert.partialDeepStrictEqual(world.events[0], {
                username: USERNAME, sessionId: SESSION_ID, suggestedType: 'C6idLarge', suggestedTypeName: 'c2d',
                pattern: 'neverUsed', typeName: 'x128',
            })
            assert.equal(world.stored().adviceState, AdviceState.NOTIFIED)
        })

        test('waits for the minimum observation however much is wasted', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'X2idn32xlarge', minutesActive: 19}, aUsage({minutes: 19}))

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('waits until the accumulated waste passes the threshold', async () => {
            const notYet = aWorld()
            notYet.givenSession({instanceType: 'M6a4xlarge', minutesActive: 60}, aUsage({minutes: 60}))
            const now = aWorld()
            now.givenSession({instanceType: 'M6a4xlarge', minutesActive: 90}, aUsage({minutes: 90}))

            await notYet.run()
            await now.run()

            assert.equal(notYet.events.length, 0)
            assert.equal(now.events.length, 1)
        })

        test('never advises a session whose readings do not cover its time', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'M6a4xlarge', minutesActive: 300}, aUsage({minutes: 200, samples: 200}))

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('never judges GPU use without GPU readings', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'G52xlarge', minutesActive: 120}, aUsage({minutes: 120, gpuSamples: 0}))

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('stays silent while the expiry notice is showing', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'X2idn32xlarge', minutesActive: 60, notificationState: NotificationState.NOTIFIED},
                aUsage({minutes: 60})
            )

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('leaves a session that fits its type alone', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 600},
                aUsage({minutes: 600, coresHist: coresHistogram({16: 600}), activeMinutes: 600})
            )

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('skips sessions of a type the catalog no longer has', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'Retired', minutesActive: 600}, aUsage({minutes: 600}))

            await world.run()

            assert.equal(world.events.length, 0)
        })

        test('reports the waste rate of the running sessions per instance type', async () => {
            const world = aWorld()
            world.givenSession({instanceType: 'M6a4xlarge', minutesActive: 30}, aUsage({minutes: 30}))

            await world.run()

            assert.ok(Math.abs(world.wasteRates.at(-1).get('M6a4xlarge') - (0.7704 - 0.0204)) < 1e-9)
        })
    })

    describe('modes', () => {
        test('log mode counts each session once and tells no one', async () => {
            const world = aWorld({mode: 'log'})
            world.givenSession({instanceType: 'X2idn32xlarge', minutesActive: 60}, aUsage({minutes: 60}))

            await world.run()
            await world.run()

            assert.deepEqual(world.advised, [{pattern: 'idle', mode: 'log', instanceType: 'X2idn32xlarge'}])
            assert.equal(world.events.length, 0)
            assert.equal(world.stored().adviceState, AdviceState.NONE)
        })

        test('off mode does nothing', async () => {
            const world = aWorld({mode: 'off'})
            world.givenSession({instanceType: 'X2idn32xlarge', minutesActive: 60}, aUsage({minutes: 60}))

            await world.run()

            assert.equal(world.events.length, 0)
            assert.deepEqual(world.advised, [])
        })
    })

    describe('the advice email', () => {
        test('emails unacknowledged advice that still applies', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(61)},
                aUsage({minutes: 180})
            )

            await world.run()

            assert.equal(world.emails.length, 1)
            assert.equal(world.emails[0].username, USERNAME)
            assert.equal(world.emails[0].subject, 'Your SEPAL session could cost less')
            assert.match(world.emails[0].content, /t1/)
            assert.equal(world.stored().adviceState, AdviceState.EMAILED)
        })

        test('emails the type that fits now, and the stored advice follows it', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(61)},
                aUsage({minutes: 180, peakRamGiB: 5})
            )

            await world.run()

            assert.match(world.emails[0].content, /m2/)
            assert.equal(world.stored().adviceInstanceType, 'M6aLarge')
        })

        test('waits until the advice has been showing long enough', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(30)},
                aUsage({minutes: 180})
            )

            await world.run()

            assert.equal(world.emails.length, 0)
        })

        test('resolves instead of emailing when the session grew into its type', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(61)},
                aUsage({minutes: 180, coresHist: coresHistogram({16: 180}), activeMinutes: 180})
            )

            await world.run()

            assert.equal(world.emails.length, 0)
            assert.equal(world.stored().adviceState, AdviceState.RESOLVED)
            assert.deepEqual(world.changed, [{username: USERNAME}])
        })

        test('sends no advice email while the expiry notice is showing', async () => {
            const world = aWorld()
            world.givenSession(
                {
                    instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(61),
                    notificationState: NotificationState.NOTIFIED,
                },
                aUsage({minutes: 180})
            )

            await world.run()

            assert.equal(world.emails.length, 0)
            assert.equal(world.stored().adviceState, AdviceState.NOTIFIED)
        })

        test('decides nothing while the readings are missing', async () => {
            const world = aWorld()
            world.givenSession(
                {instanceType: 'M6a4xlarge', minutesActive: 180, ...advisedMinutesAgo(61)},
                aUsage({minutes: 30, samples: 30})
            )

            await world.run()

            assert.equal(world.emails.length, 0)
            assert.equal(world.stored().adviceState, AdviceState.NOTIFIED)
        })
    })
})

const NOW = new Date('2026-12-15T12:00:00Z')
const SESSION_ID = 's-1'
const USERNAME = 'alice'

const minutesBefore = minutes => new Date(NOW.getTime() - minutes * 60_000)

const advisedMinutesAgo = minutes => ({
    adviceState: AdviceState.NOTIFIED,
    adviceTime: minutesBefore(minutes),
    adviceInstanceType: 'T3aSmall',
})

const coresHistogram = minutesByCores => {
    const hist = new Array(CORES_EDGES.length + 1).fill(0)
    Object.entries(minutesByCores).forEach(([cores, minutes]) => {
        hist[bucketIndex(Number(cores), CORES_EDGES)] += minutes
    })
    return hist
}

// An idle session's readings, covering every minute; minutes, samples and gpuSamples follow
// `minutes` unless overridden.
const aUsage = ({minutes = 60, ...overrides} = {}) => ({
    minutes,
    samples: minutes,
    gpuSamples: minutes,
    coresHist: coresHistogram({0.1: minutes}),
    peakRamGiB: 0.5,
    activeMinutes: 0,
    gpuActiveMinutes: 0,
    ...overrides,
})

const aWorld = ({mode = 'notify'} = {}) => {
    const sessions = new Map()
    const usages = new Map()
    const world = {
        events: [],
        emails: [],
        changed: [],
        advised: [],
        wasteRates: [],
    }

    const sessionRepo = {
        sessions: async states => [...sessions.values()].filter(({state}) => states.includes(state)),
        notifyAdvice: async (id, instanceType) =>
            transition(id, s => s.state === State.ACTIVE && s.adviceState === AdviceState.NONE,
                {adviceState: AdviceState.NOTIFIED, adviceTime: NOW, adviceInstanceType: instanceType}),
        markAdviceEmailed: async (id, adviceTime, instanceType) =>
            transition(id, s => observed(s, adviceTime), {adviceState: AdviceState.EMAILED, adviceInstanceType: instanceType}),
        resolveAdvice: async (id, adviceTime) =>
            transition(id, s => observed(s, adviceTime), {adviceState: AdviceState.RESOLVED}),
        adviceDueForEmail: async olderThan => [...sessions.values()].filter(s =>
            s.state === State.ACTIVE && s.adviceState === AdviceState.NOTIFIED && s.adviceTime < olderThan),
    }

    const observed = (session, adviceTime) =>
        session.adviceState === AdviceState.NOTIFIED && session.adviceTime.getTime() === adviceTime.getTime()

    const transition = (id, guard, changes) => {
        const session = sessions.get(id)
        if (!session || !guard(session)) {
            return false
        }
        sessions.set(id, createWorkerSession({...session, ...changes}))
        return true
    }

    const usageRepo = {
        sessionUsages: async requested => new Map(
            requested.filter(({id}) => usages.has(id)).map(({id, instanceType}) => [id, {instanceType, ...usages.get(id)}])
        ),
    }

    world.givenSession = ({minutesActive, ...over}, usage) => {
        const session = createWorkerSession({
            id: SESSION_ID, state: State.ACTIVE, username: USERNAME, workerType: 'sandbox',
            instance: {id: 'i-1', host: 'host-1'}, activeTime: minutesBefore(minutesActive), ...over,
        })
        sessions.set(session.id, session)
        usages.set(session.id, usage)
    }

    world.stored = () => sessions.get(SESSION_ID)

    const loggedSessionIds = new Set()
    world.run = () => adviseSessions({
        sessionRepo,
        usageRepo,
        instanceTypeById: Object.fromEntries(INSTANCE_TYPES.map(type => [type.id, type])),
        catalog: INSTANCE_TYPES,
        policy: {mode, minObservationMinutes: 20, wasteThresholdUsd: 1, emailMinutes: 60},
        sampleRetentionDays: 30,
        emitSessionUsageAdvice: payload => world.events.push(payload),
        emitSessionChanged: payload => world.changed.push(payload),
        sendEmail: email => world.emails.push(email),
        homeUrl: 'https://sepal.example',
        metrics: {
            advised: labels => world.advised.push(labels),
            setWasteRates: rates => world.wasteRates.push(rates),
        },
        loggedSessionIds,
        clock: () => NOW,
    })

    return world
}
