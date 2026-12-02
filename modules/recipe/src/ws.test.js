import assert from 'node:assert/strict'
import {beforeEach, describe, it} from 'node:test'

import {Subject} from 'rxjs'

import {createRecipeWsProtocol} from './ws.js'

let sent
let changes$
let handler

beforeEach(() => {
    sent = []
    changes$ = new Subject()
    handler = createRecipeWsProtocol({changes$})({send: message => sent.push(message), stop$: new Subject()})
})

describe('recipe ws protocol', () => {
    it('asks a new subscription to reload both lists', () => {
        subscriptionUp({clientId: 'c1', subscriptionId: 's1'})

        assert.deepEqual(sent, [{clientId: 'c1', subscriptionId: 's1', data: {changed: ['folders', 'recipes']}}])
    })

    it('sends a change to every tab of its user, whatever the username case', () => {
        subscriptionUp({username: 'Alice', clientId: 'c1', subscriptionId: 's1'})
        subscriptionUp({username: 'alice', clientId: 'c2', subscriptionId: 's2'})
        sent.length = 0

        changes$.next({username: 'ALICE', changed: ['recipes']})

        assert.deepEqual(sent, [{username: 'alice', data: {changed: ['recipes']}}])
    })

    it('sends nothing for a user without a subscription', () => {
        subscriptionUp({username: 'alice'})
        sent.length = 0

        changes$.next({username: 'bob', changed: ['folders']})

        assert.deepEqual(sent, [])
    })

    it('forgets subscriptions on subscriptionDown, clientDown and userDown', () => {
        for (const [event, message] of [
            ['subscriptionDown', {subscriptionId: 's1'}],
            ['clientDown', {clientId: 'c1'}],
            ['userDown', {}]
        ]) {
            subscriptionUp({username: 'alice', clientId: 'c1', subscriptionId: 's1'})
            sent.length = 0

            handler({event, user: {username: 'alice'}, ...message})
            changes$.next({username: 'alice', changed: ['recipes']})

            assert.deepEqual(sent, [], event)
        }
    })
})

const subscriptionUp = ({username = 'alice', clientId = 'c1', subscriptionId = 's1'} = {}) =>
    handler({event: 'subscriptionUp', user: {username}, clientId, subscriptionId})
