import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {Subject} from 'rxjs'

import {createBudgetWsProtocol} from './ws.js'

// flush pending promise chains (the snapshot path is async fire-and-forget)
const flush = () => new Promise(resolve => setImmediate(resolve))

const DTO = {
    monthlyInstanceBudget: 10,
    monthlyInstanceSpending: 2,
    monthlyStorageBudget: 5,
    monthlyStorageSpending: 1,
    storageQuota: 100,
    storageUsed: 30,
    costPerGbMonth: 0.3,
    budgetUpdateRequest: null,
}

const PAYLOAD = {
    spending: {
        monthlyInstanceBudget: 10,
        monthlyInstanceSpending: 2,
        monthlyStorageBudget: 5,
        monthlyStorageSpending: 1,
        storageQuota: 100,
        storageUsed: 30,
        costPerGbMonth: 0.3,
    },
    budgetUpdateRequest: null,
}

const SNAPSHOT = {...PAYLOAD, pendingBudgetRequests: 2}

const REPORT = {
    username: 'bob',
    instanceSpending: 2,
    storageSpending: 1,
    storageUsage: 30,
    instanceBudget: 10,
    storageBudget: 5,
    storageQuota: 100,
    costPerGbMonth: 0.3,
    budgetUpdateRequest: {message: 'More, please', instanceSpending: 20, storageSpending: 5, storageQuota: 100},
}

const setup = ({userSpending, pendingRequestCount = async () => 2} = {}) => {
    const sent = []
    const spending$ = new Subject()
    const budgetChange$ = new Subject()
    const stop$ = new Subject()
    const budgetManager = {
        userSpending: userSpending ?? (async () => DTO),
        commands: {pendingRequestCount},
    }
    const protocol = createBudgetWsProtocol({budgetManager, spending$, budgetChange$})
    const handler = protocol({send: message => sent.push(message), stop$})
    return {sent, spending$, budgetChange$, stop$, handler}
}

const subscriptionUp = (handler, {username = 'alice', clientId = 'c1', subscriptionId = 's1'} = {}) =>
    handler({event: 'subscriptionUp', user: {username}, clientId, subscriptionId})

const ADMIN = {username: 'admin', roles: ['application_admin']}

const watchUsers = async (handler, {user = ADMIN, clientId = 'c1', subscriptionId = 's1'} = {}) => {
    handler({event: 'subscriptionUp', user, clientId, subscriptionId})
    await flush()
    handler({user, clientId, subscriptionId, data: {watchUsers: true}})
}

describe('budget ws protocol', () => {
    it('unicasts a snapshot of the spending and the number of pending requests on subscriptionUp', async () => {
        const {sent, handler} = setup()
        subscriptionUp(handler)
        await flush()
        assert.deepEqual(sent, [{clientId: 'c1', subscriptionId: 's1', data: SNAPSHOT}])
    })

    it('forwards a spending$ emission to all tabs of a subscribed user', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler)
        await flush()
        sent.length = 0
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [{username: 'alice', data: PAYLOAD}])
    })

    it('ignores spending$ emissions for users without a subscription', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler)
        await flush()
        sent.length = 0
        spending$.next({username: 'bob', spending: DTO})
        assert.deepEqual(sent, [])
    })

    it('forwards one multicast per emission even with multiple subscriptions', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler, {username: 'alice', clientId: 'c1', subscriptionId: 's1'})
        subscriptionUp(handler, {username: 'alice', clientId: 'c2', subscriptionId: 's2'})
        await flush()
        sent.length = 0
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [{username: 'alice', data: PAYLOAD}])
    })

    it('stops forwarding after subscriptionDown', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler)
        await flush()
        handler({event: 'subscriptionDown', user: {username: 'alice'}, clientId: 'c1', subscriptionId: 's1'})
        sent.length = 0
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [])
    })

    it('drops all of a client\'s subscriptions on clientDown', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler, {clientId: 'c1', subscriptionId: 's1'})
        subscriptionUp(handler, {clientId: 'c1', subscriptionId: 's2'})
        await flush()
        handler({event: 'clientDown', user: {username: 'alice'}, clientId: 'c1'})
        sent.length = 0
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [])
    })

    it('drops all of a user\'s subscriptions on userDown', async () => {
        const {sent, spending$, handler} = setup()
        subscriptionUp(handler, {clientId: 'c1', subscriptionId: 's1'})
        subscriptionUp(handler, {clientId: 'c2', subscriptionId: 's2'})
        await flush()
        handler({event: 'userDown', user: {username: 'alice'}})
        sent.length = 0
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [])
    })

    it('unicasts a fresh snapshot on a {refresh: true} data message', async () => {
        const {sent, handler} = setup()
        subscriptionUp(handler)
        await flush()
        sent.length = 0
        handler({user: {username: 'alice'}, clientId: 'c1', subscriptionId: 's1', data: {refresh: true}})
        await flush()
        assert.deepEqual(sent, [{clientId: 'c1', subscriptionId: 's1', data: SNAPSHOT}])
    })

    it('swallows snapshot failures without sending or crashing', async () => {
        const {sent, handler} = setup({
            userSpending: async () => {
                throw new Error('db down')
            },
        })
        subscriptionUp(handler)
        await flush()
        assert.deepEqual(sent, [])
    })

    it('unsubscribes from spending$ on stop$', async () => {
        const {sent, spending$, stop$, handler} = setup()
        subscriptionUp(handler)
        await flush()
        sent.length = 0
        stop$.next()
        spending$.next({username: 'alice', spending: DTO})
        assert.deepEqual(sent, [])
    })
})

describe('watching the budgets of all users', () => {
    it('sends an admin the changed budget of another user in the report row shape', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler)
        sent.length = 0

        budgetChange$.next({username: 'bob', report: REPORT})

        assert.deepEqual(sent, [{clientId: 'c1', subscriptionId: 's1', data: {
            userBudget: {
                username: 'bob',
                quota: {
                    current: {instanceSpending: 2, storageSpending: 1, storageQuota: 30},
                    budget: {instanceSpending: 10, storageSpending: 5, storageQuota: 100},
                    budgetUpdateRequest: REPORT.budgetUpdateRequest,
                },
            },
        }}])
    })

    it('leaves out an admin\'s subscriptions that did not ask for it', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler, {subscriptionId: 'watching'})
        handler({event: 'subscriptionUp', user: ADMIN, clientId: 'c1', subscriptionId: 'own'})
        await flush()
        sent.length = 0

        budgetChange$.next({username: 'bob', report: REPORT})

        assert.deepEqual(sent.map(({subscriptionId}) => subscriptionId), ['watching'])
    })

    it('is refused to a non-admin', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler, {user: {username: 'alice', roles: []}})
        sent.length = 0

        budgetChange$.next({username: 'bob', report: REPORT})

        assert.deepEqual(sent, [])
    })

    it('ends when the admin is demoted', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler)
        sent.length = 0

        handler({event: 'userUpdated', user: {username: 'admin', roles: []}})
        budgetChange$.next({username: 'bob', report: REPORT})

        assert.deepEqual(sent, [])
    })

    it('outlasts other changes to the admin', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler)
        sent.length = 0

        handler({event: 'userUpdated', user: {...ADMIN, name: 'New name'}})
        budgetChange$.next({username: 'bob', report: REPORT})

        assert.equal(sent.length, 1)
    })

    it('ends with the subscription', async () => {
        const {sent, budgetChange$, handler} = setup()
        await watchUsers(handler)
        sent.length = 0

        handler({event: 'subscriptionDown', user: ADMIN, clientId: 'c1', subscriptionId: 's1'})
        budgetChange$.next({username: 'bob', report: REPORT})

        assert.deepEqual(sent, [])
    })
})

describe('the number of pending budget requests', () => {
    it('is broadcast when a budget changes, once per user however many subscriptions they have', async () => {
        const {sent, budgetChange$, handler} = setup()
        subscriptionUp(handler)
        subscriptionUp(handler, {subscriptionId: 's2'})
        subscriptionUp(handler, {username: 'carol', clientId: 'c2', subscriptionId: 's3'})
        await flush()
        sent.length = 0

        budgetChange$.next({username: 'bob', report: REPORT})
        await flush()

        assert.deepEqual(sent, [
            {username: 'alice', data: {pendingBudgetRequests: 2}},
            {username: 'carol', data: {pendingBudgetRequests: 2}},
        ])
    })

    it('is skipped when it cannot be counted, without breaking the connection', async () => {
        const answers = [async () => 2, async () => { throw new Error('db down') }, async () => 3]
        const {sent, budgetChange$, handler} = setup({pendingRequestCount: () => answers.shift()()})
        subscriptionUp(handler)
        await flush()
        sent.length = 0

        budgetChange$.next({username: 'bob', report: REPORT})
        await flush()
        budgetChange$.next({username: 'bob', report: REPORT})
        await flush()

        assert.deepEqual(sent.map(({data}) => data), [{pendingBudgetRequests: 3}])
    })
})
