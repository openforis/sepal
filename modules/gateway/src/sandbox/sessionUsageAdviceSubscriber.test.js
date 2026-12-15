import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {Subject} from 'rxjs'

import {WORKER_SESSION_USAGE_ADVICE} from '#sepal/event/definitions'

import {QUEUE, SESSION_USAGE_ADVICE_TOPIC, sessionUsageAdviceSubscriber} from './sessionUsageAdviceSubscriber.js'

const ADVICE = {
    username: 'alice', sessionId: 's-1', name: 'crazy-banana', typeName: 'm16',
    suggestedType: 'M6aXlarge', suggestedTypeName: 'm4', pattern: 'oversized',
    peakCores: 2, peakRamGiB: 6, currentHourlyCost: 0.7704, suggestedHourlyCost: 0.1926,
    wasteRatePerHour: 0.5778,
}

describe('sessionUsageAdviceSubscriber', () => {
    test('listens on the worker\'s usage advice topic', () => {
        const {queue, topic} = sessionUsageAdviceSubscriber(new Subject())

        assert.equal(queue, QUEUE)
        assert.equal(topic, SESSION_USAGE_ADVICE_TOPIC)
        assert.equal(topic, 'workerSession.SessionUsageAdvice')
    })

    test('relays the advice to the user\'s browsers with every field', () => {
        const {events, handler} = subscribed()

        handler('workerSession.SessionUsageAdvice', ADVICE)

        assert.deepEqual(events, [{type: WORKER_SESSION_USAGE_ADVICE, data: ADVICE}])
    })

    test('drops advice without a username or session, which would reach every user', () => {
        const {events, handler} = subscribed()

        handler('workerSession.SessionUsageAdvice', {...ADVICE, username: undefined})
        handler('workerSession.SessionUsageAdvice', {...ADVICE, sessionId: undefined})
        handler('workerSession.SessionUsageAdvice', undefined)

        assert.deepEqual(events, [])
    })
})

const subscribed = () => {
    const event$ = new Subject()
    const events = []
    event$.subscribe(event => events.push(event))
    const {handler} = sessionUsageAdviceSubscriber(event$)
    return {events, handler}
}
