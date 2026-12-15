import assert from 'node:assert/strict'
import {test} from 'node:test'

import {Subject} from 'rxjs'

import {CLIENT_DOWN, CLIENT_UP, MODULE_UP, SUBSCRIPTION_DOWN, SUBSCRIPTION_UP, USER_UP, WORKER_SESSION_USAGE_ADVICE} from '#sepal/event/definitions'

import {initializeEvents} from './websocket-events.js'
import {UserQueue} from './websocket-user-queue.js'

test('subscription events reach the module in the order published, with the user they carry', () => {
    const {event$, sentEvents} = anEventsHandler()
    const user = {username: 'alice'}
    const subscription = {module: 'recipe', username: 'alice', clientId: 'c1', subscriptionId: 's1', user}

    event$.next({type: SUBSCRIPTION_DOWN, data: subscription})
    event$.next({type: SUBSCRIPTION_UP, data: subscription})

    assert.deepEqual(sentEvents, [
        ['recipe', SUBSCRIPTION_DOWN, {user, clientId: 'c1', subscriptionId: 's1'}],
        ['recipe', SUBSCRIPTION_UP, {user, clientId: 'c1', subscriptionId: 's1'}]
    ])
})

test('a client coming up is announced to every module with the user it carries', () => {
    const {event$, broadcastEvents} = anEventsHandler()
    const user = {username: 'alice'}

    event$.next({type: CLIENT_UP, data: {username: 'alice', clientId: 'c1', user}})

    assert.deepEqual(broadcastEvents, [[CLIENT_UP, {user, clientId: 'c1'}]])
})

test('a module coming up hears of each connected client before events published for that client later', async () => {
    const {event$, userQueue, answer, moduleBound} = anEventsHandler({clients: [{username: 'alice', clientId: 'c1'}]})
    const alice = {username: 'alice'}
    event$.next({type: MODULE_UP, data: {module: 'recipe'}})
    userQueue.publish('alice', CLIENT_DOWN, {username: 'alice', clientId: 'c1'})

    answer(2)
    answer(0)
    answer(1)
    await delivered()

    assert.deepEqual(moduleBound, [
        ['recipe', USER_UP, {user: alice}],
        ['recipe', CLIENT_UP, {clientId: 'c1', user: alice}],
        ['all', CLIENT_DOWN, {user: alice, clientId: 'c1'}]
    ])
})

test('usage advice reaches the user\'s own browsers, without the username', () => {
    const {event$, userEvents} = anEventsHandler()
    const advice = {
        sessionId: 's-1', name: 'crazy-banana', typeName: 'm16', suggestedType: 'M6aXlarge', suggestedTypeName: 'm4',
        pattern: 'oversized', peakCores: 2, peakRamGiB: 6, currentHourlyCost: 0.7704, suggestedHourlyCost: 0.1926,
        wasteRatePerHour: 0.5778,
    }

    event$.next({type: WORKER_SESSION_USAGE_ADVICE, data: {username: 'alice', ...advice}})

    assert.deepEqual(userEvents, [['alice', WORKER_SESSION_USAGE_ADVICE, advice]])
})

const anEventsHandler = ({clients = []} = {}) => {
    const event$ = new Subject()
    const sentEvents = []
    const broadcastEvents = []
    const userEvents = []
    const moduleBound = []
    const lookups = []
    const servers = {
        sendEvent: (...args) => {
            sentEvents.push(args)
            moduleBound.push(args)
        },
        broadcastEvent: (...args) => {
            broadcastEvents.push(args)
            moduleBound.push(['all', ...args])
        }
    }
    const userStore = {
        getUser$: username => {
            const lookup$ = new Subject()
            lookups.push(() => lookup$.next({username}))
            return lookup$
        }
    }
    const userQueue = new UserQueue({userStore, event$, servers})
    initializeEvents({
        servers,
        clients: {
            broadcastEvent: () => {},
            broadcast: () => {},
            sendEventToUser: (...args) => userEvents.push(args),
            forEachUser: callback => [...new Set(clients.map(({username}) => username))].forEach(callback),
            forEach: callback => clients.forEach(callback)
        },
        userQueue,
        event$
    })
    return {event$, userQueue, answer: index => lookups[index](), sentEvents, broadcastEvents, userEvents, moduleBound}
}

const delivered = () => new Promise(resolve => setImmediate(resolve))
