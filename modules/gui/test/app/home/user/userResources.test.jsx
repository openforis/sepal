// What the resources section shows, read from the current user's report in the store.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {UserResources} from '~/app/home/user/userResources'
import {initStore} from '~/store'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages((key, values) => values?.percentage === undefined ? key : `${key}:${values.percentage}`)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('the user resources', () => {
    let mounted = []

    afterEach(() => mounted.splice(0).reverse().forEach(release => release()))

    it('shows what is used left of the bar of each resource, and the maximum right of it', () => {
        expect(cells(render(spending()))).toEqual([
            'user.report.resources.used', 'user.report.resources.max',
            'user.report.resources.instanceSpending', '12%', 'user.report.usage:12', '$ 100/mo.',
            'user.report.resources.storageSpending', '50%', 'user.report.usage:50', '$ 2.00/mo.',
            'user.report.resources.storageSpace', '25%', 'user.report.usage:25', '20.0 GB'
        ])
    })

    it('fills each bar up to what is used', () => {
        const [instanceSpending] = meters(render(spending()))

        expect(instanceSpending.firstChild.style.width).toBe('12%')
    })

    it('stops the bar at the end of its line when over budget, reporting the true percentage', () => {
        const [instanceSpending] = meters(render(spending({monthlyInstanceSpending: 150})))

        expect(instanceSpending.firstChild.style.width).toBe('100%')
        expect(instanceSpending.getAttribute('aria-label')).toBe('user.report.usage:150')
    })

    it.each([
        {used: 70, color: 'var(--success-color)'},
        {used: 71, color: 'var(--warning-color)'},
        {used: 90, color: 'var(--warning-color)'},
        {used: 91, color: 'var(--error-color)'}
    ])('colours a bar $color at $used% used', ({used, color}) => {
        const [instanceSpending] = meters(render(spending({monthlyInstanceSpending: used})))

        expect(instanceSpending.style.getPropertyValue('--color')).toBe(color)
    })

    it('shows nothing used of a resource with no budget', () => {
        const [instanceSpending] = meters(render(spending({monthlyInstanceSpending: 3, monthlyInstanceBudget: 0})))

        expect(instanceSpending.firstChild.style.width).toBe('0%')
    })

    it('shows nothing until the report has loaded', () => {
        expect(render(undefined).textContent).toBe('')
    })

    const render = spending => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const store = createStore((state = {user: {currentUserReport: spending && {spending}}}) => state)
        const restoreStore = initStore(store)
        const root = createRoot(container)
        act(() => root.render(
            <Provider store={store}>
                <UserResources/>
            </Provider>
        ))
        mounted.push(() => {
            act(() => root.unmount())
            container.remove()
            restoreStore()
        })
        return container
    }
})

const spending = overrides => ({
    monthlyInstanceSpending: 12,
    monthlyInstanceBudget: 100,
    monthlyStorageSpending: 1,
    monthlyStorageBudget: 2,
    storageUsed: 5,
    storageQuota: 20,
    ...overrides
})

const meters = container => [...container.querySelectorAll('[role=img]')]

const cells = container => [...container.firstChild.children]
    .map(cell => cell.getAttribute('aria-label') ?? cell.textContent)
    .filter(Boolean)
