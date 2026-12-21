import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {BudgetMonitor} from '~/app/home/monitoring/budgetMonitor'
import {initStore, select} from '~/store'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'

// What the budget module pushes to a logged in user.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SPENDING = {
    monthlyInstanceBudget: 10, monthlyInstanceSpending: 2, monthlyStorageBudget: 5, monthlyStorageSpending: 1,
    storageQuota: 100, storageUsed: 30, costPerGbMonth: 0.3
}

let downstream$, root, restoreStore

stubPanelApi(() => ({budget: {ws: () => ({downstream$, upstream$: new Subject()})}}))

beforeEach(() => {
    downstream$ = new Subject()
})

afterEach(() => {
    act(() => root.unmount())
    restoreStore()
})

describe('the budget monitor', () => {
    it('keeps the user\'s spending', () => {
        render()

        act(() => downstream$.next({data: {spending: SPENDING, budgetUpdateRequest: null}}))

        expect(select('user.currentUserReport.spending.monthlyInstanceBudget')).toBe(10)
    })

    it('ignores messages about anything else', () => {
        render()
        act(() => downstream$.next({data: {spending: SPENDING, budgetUpdateRequest: null}}))

        act(() => downstream$.next({data: {pendingBudgetRequests: 2}}))

        expect(select('user.currentUserReport.spending.monthlyInstanceBudget')).toBe(10)
    })
})

const render = () => {
    restoreStore = initStore(createStore(
        (state = {user: {currentUser: {username: 'someone'}}}, action) =>
            action.reduce ? action.reduce(state) : state
    ))
    root = createRoot(document.createElement('div'))
    act(() => root.render(<BudgetMonitor/>))
}
