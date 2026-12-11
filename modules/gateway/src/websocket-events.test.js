import assert from 'node:assert/strict'
import {test} from 'node:test'

import {Subject} from 'rxjs'

import {CLIENT_DOWN, CLIENT_UP, MODULE_UP, SUBSCRIPTION_DOWN, SUBSCRIPTION_UP, USER_UP} from '#sepal/event/definitions'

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

const anEventsHandler = ({clients = []} = {}) => {
    const event$ = new Subject()
    const sentEvents = []
    const broadcastEvents = []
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
            forEachUser: callback => [...new Set(clients.map(({username}) => username))].forEach(callback),
            forEach: callback => clients.forEach(callback)
        },
        userQueue,
        event$
    })
    return {event$, userQueue, answer: index => lookups[index](), sentEvents, broadcastEvents, moduleBound}
}

const delivered = () => new Promise(resolve => setImmediate(resolve))
