import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {Subject} from 'rxjs'

import {createBudgetManager} from './budgetManager.js'
import {createBudgetComponent} from './index.js'

describe('publishing a budget change', () => {
    it('reports the pending request to the user it belongs to and to those watching all users', async () => {
        const request = {message: 'More, please', instanceSpending: 20, storageSpending: 5, storageQuota: 100}
        const {component, spendings, budgetChanges} = setup({budgetUpdateRequest: async () => request})

        await component.publishBudgetChange('bob')

        assert.partialDeepStrictEqual(spendings, [{username: 'bob', spending: {budgetUpdateRequest: request}}])
        assert.partialDeepStrictEqual(budgetChanges, [{username: 'bob', report: {budgetUpdateRequest: request}}])
    })

    it('does not fail the change it announces', async () => {
        const {component, spendings, budgetChanges} = setup({
            budgetUpdateRequest: async () => {
                throw new Error('db down')
            },
        })

        await component.publishBudgetChange('bob')

        assert.deepEqual([...spendings, ...budgetChanges], [])
    })
})

const setup = ({budgetUpdateRequest}) => {
    const spending$ = new Subject()
    const budgetChange$ = new Subject()
    const spendings = []
    const budgetChanges = []
    spending$.subscribe(spending => spendings.push(spending))
    budgetChange$.subscribe(change => budgetChanges.push(change))
    const now = new Date('2026-12-15T12:00:00Z')
    const repo = {
        userInstanceUses: async () => [],
        userStorageUse: async () => ({gbHours: 0, gb: 0, updateTime: now}),
        lastUserStorageUse: async () => ({gbHours: 0, gb: 0, updateTime: now}),
        userBudget: async () => ({instanceSpending: 10, storageSpending: 5, storageQuota: 100}),
        budgetUpdateRequest,
    }
    const pricing = {hourlyCostByInstanceType: () => ({}), storageCostPerGbMonth: 0.3}
    const budgetManager = createBudgetManager({repo, pricing, clock: () => now})
    const component = createBudgetComponent({budgetManager, spending$, budgetChange$})
    return {component, spendings, budgetChanges}
}
