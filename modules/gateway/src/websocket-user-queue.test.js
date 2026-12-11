import assert from 'node:assert/strict'
import {test} from 'node:test'

import {of, Subject, throwError} from 'rxjs'

import {CLIENT_DOWN, CLIENT_UP, SUBSCRIPTION_DOWN, SUBSCRIPTION_UP} from '#sepal/event/definitions'

import {UserQueue} from './websocket-user-queue.js'

test('a user\'s items are delivered in the order they were queued, even when an earlier lookup is slower', async () => {
    const {queue, release, published} = aQueue({slow: ['alice']})
    queue.publish('alice', SUBSCRIPTION_DOWN, {clientId: 'c', subscriptionId: 's'})
    queue.publish('alice', SUBSCRIPTION_UP, {clientId: 'c', subscriptionId: 's'})
    await delivered()

    release('alice')
    await delivered()

    assert.deepEqual(published().map(({type}) => type), [SUBSCRIPTION_DOWN, SUBSCRIPTION_UP])
})

test('one user\'s slow lookup does not hold up another user', async () => {
    const {queue, published} = aQueue({slow: ['alice']})
    queue.publish('alice', CLIENT_UP, {clientId: 'a'})
    queue.publish('bob', CLIENT_UP, {clientId: 'b'})

    await delivered()

    assert.deepEqual(published(), [{type: CLIENT_UP, data: {clientId: 'b', user: {username: 'bob'}}}])
})

test('a forwarded message carries the user and keeps its place among the user\'s events', async () => {
    const {queue, release, deliveries} = aQueue({slow: ['alice']})
    const message = {clientId: 'c', subscriptionId: 's', data: {remove: 'folder'}}
    queue.publish('alice', CLIENT_UP, {clientId: 'c'})
    queue.forward('alice', 'user-files', message)
    queue.publish('alice', CLIENT_DOWN, {clientId: 'c'})
    await delivered()

    release('alice')
    await delivered()

    assert.deepEqual(deliveries(), [
        {type: CLIENT_UP, data: {clientId: 'c', user: {username: 'alice'}}},
        {module: 'user-files', message: {...message, user: {username: 'alice'}}},
        {type: CLIENT_DOWN, data: {clientId: 'c', user: {username: 'alice'}}}
    ])
})

test('an item whose lookup fails is skipped, and the user\'s next item still goes out', async () => {
    const {queue, published} = aQueue({failFirst: ['alice']})
    queue.publish('alice', CLIENT_UP, {clientId: 'c'})
    queue.publish('alice', CLIENT_DOWN, {clientId: 'c'})

    await delivered()

    assert.deepEqual(published().map(({type}) => type), [CLIENT_DOWN])
})

test('an item for a user the store does not know is skipped', async () => {
    const {queue, deliveries} = aQueue({unknown: ['mallory']})
    queue.publish('mallory', CLIENT_UP, {clientId: 'c'})
    queue.forward('mallory', 'user-files', {clientId: 'c'})

    await delivered()

    assert.deepEqual(deliveries(), [])
})

test('a user\'s items stay in order after the user\'s queue has emptied', async () => {
    const {queue, release, published} = aQueue({slow: ['alice']})
    queue.publish('alice', CLIENT_UP, {clientId: 'c'})
    queue.publish('alice', SUBSCRIPTION_UP, {clientId: 'c', subscriptionId: 's'})
    release('alice')
    await delivered()

    queue.publish('alice', SUBSCRIPTION_DOWN, {clientId: 'c', subscriptionId: 's'})
    queue.publish('alice', CLIENT_DOWN, {clientId: 'c'})
    await delivered()

    assert.deepEqual(published().map(({type}) => type), [CLIENT_UP, SUBSCRIPTION_UP, SUBSCRIPTION_DOWN, CLIENT_DOWN])
})

test('a user\'s lookups overlap, so an item waits only for the user\'s earlier items to go out', async () => {
    const {queue, release, published} = aQueue({slow: ['alice', 'alice']})
    queue.publish('alice', CLIENT_UP, {clientId: 'c'})
    queue.publish('alice', CLIENT_DOWN, {clientId: 'c'})
    release('alice', 1)
    await delivered()

    release('alice', 0)
    await delivered()

    assert.deepEqual(published().map(({type}) => type), [CLIENT_UP, CLIENT_DOWN])
})

test('an item whose lookup takes over 30 seconds stops holding back the user\'s later items, and goes out once looked up', async t => {
    t.mock.timers.enable({apis: ['setTimeout', 'setInterval']})
    const {queue, release, published} = aQueue({slow: ['alice']})
    queue.publish('alice', SUBSCRIPTION_UP, {clientId: 'c', subscriptionId: 's'})
    queue.publish('alice', CLIENT_UP, {clientId: 'c'})
    await delivered()

    t.mock.timers.tick(30 * 1000)
    await delivered()
    const beforeLookup = published().map(({type}) => type)
    release('alice')
    await delivered()

    assert.deepEqual(beforeLookup, [CLIENT_UP])
    assert.deepEqual(published().map(({type}) => type), [CLIENT_UP, SUBSCRIPTION_UP])
})

const aQueue = ({slow = [], failFirst = [], unknown = []} = {}) => {
    const gates = new Map()
    const held = [...slow]
    const failing = new Set(failFirst)
    const deliveries = []
    const event$ = new Subject()
    event$.subscribe(event => deliveries.push(event))
    const servers = {send: (module, message) => deliveries.push({module, message})}
    const userStore = {
        getUser$: username => {
            if (failing.delete(username)) {
                return throwError(() => new Error('lookup failed'))
            }
            if (unknown.includes(username)) {
                return of(undefined)
            }
            const user = {username}
            if (held.includes(username)) {
                held.splice(held.indexOf(username), 1)
                const gate = new Subject()
                gates.set(username, [...gates.get(username) || [], () => gate.next(user)])
                return gate
            }
            return of(user)
        }
    }
    return {
        queue: new UserQueue({userStore, event$, servers}),
        release: (username, index = 0) => gates.get(username).splice(index, 1)[0](),
        deliveries: () => deliveries,
        published: () => deliveries.filter(({type}) => type)
    }
}

const delivered = async () => {
    for (let i = 0; i < 5; i++) {
        await new Promise(resolve => setImmediate(resolve))
    }
}
