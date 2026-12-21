import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, throwError} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {BudgetHistory} from '~/app/home/body/users/budgetHistory'
import {initStore} from '~/store'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

// What an admin reads in a user's budget history. Only the budget service answers from here.

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const getBudgetHistory$ = vi.fn()

stubPanelApi(() => ({user: {getBudgetHistory$}}))

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    container?.remove()
    restoreStore?.()
})

describe('the budget history', () => {
    it('shows the reason, limits, admin and dates of a handled request', async () => {
        await renderHistory([aRequest({
            message: 'National mosaics',
            previous: limits({instanceSpending: 10}),
            requested: limits({instanceSpending: 50}),
            assigned: limits({instanceSpending: 1234}),
            closedBy: 'admin',
            creationTime: '2026-12-12T12:00:00.000Z',
            updateTime: '2026-12-13T12:00:00.000Z'
        })])

        expect(text()).toContain('National mosaics')
        expect(columns()).toEqual(['', 'Previous', 'Requested', 'Assigned'])
        expect(limitRow('Instance spending')).toEqual(['$10', '$50', '$1234'])
        expect(text()).toContain('Requested 12 Dec 2026')
        expect(text()).toContain('Handled by admin, 13 Dec 2026')
    })

    it('shows storage space in GB', async () => {
        await renderHistory([aRequest({
            previous: limits({storageQuota: 100}),
            requested: limits({storageQuota: 500}),
            assigned: limits({storageQuota: 500})
        })])

        expect(limitRow('Storage space')).toEqual(['100 GB', '500 GB', '500 GB'])
    })

    it('marks a requested limit left as it was as rejected', async () => {
        await renderHistory([aRequest({
            previous: limits({storageSpending: 5}),
            requested: limits({storageSpending: 9}),
            assigned: limits({storageSpending: 5})
        })])

        expect(limitRow('Storage spending')).toEqual(['$5', '$9', 'Rejected'])
    })

    it('shows the assigned amount when it differs from the requested one', async () => {
        await renderHistory([aRequest({
            previous: limits({storageSpending: 5}),
            requested: limits({storageSpending: 9}),
            assigned: limits({storageSpending: 7})
        })])

        expect(limitRow('Storage spending')).toEqual(['$5', '$9', '$7'])
    })

    it('does not mark a limit the request left alone as rejected', async () => {
        await renderHistory([aRequest({previous: limits(), requested: limits(), assigned: limits()})])

        expect(text()).not.toContain('Rejected')
    })

    it('shows a change made without a request', async () => {
        await renderHistory([aRequest({
            message: null,
            previous: limits({instanceSpending: 5}),
            requested: null,
            assigned: limits({instanceSpending: 9}),
            creationTime: '2026-12-13T12:00:00.000Z',
            updateTime: '2026-12-13T12:00:00.000Z'
        })])

        expect(text()).toContain('Changed without a request')
        expect(columns()).toEqual(['', 'Previous', 'Assigned'])
        expect(limitRow('Instance spending')).toEqual(['$5', '$9'])
        expect(limitRow('Storage spending')).toEqual(['$1', '$1'])
        expect(text()).not.toContain('Requested 13 Dec 2026')
    })

    it('says so when no admin was recorded', async () => {
        await renderHistory([aRequest({closedBy: null, updateTime: '2026-12-13T12:00:00.000Z'})])

        expect(text()).toContain('Handled 13 Dec 2026 (admin not recorded)')
        expect(text()).not.toContain('Handled by')
    })

    it('says so when there is no history', async () => {
        await renderHistory([])

        expect(text()).toContain('No budget changes recorded')
    })

    it('says so when the history could not be loaded', async () => {
        await render(throwError(() => new Error('unavailable')))

        expect(text()).toContain('Could not load the budget history')
    })
})

const renderHistory = history => render(of(history))

const render = async history$ => {
    getBudgetHistory$.mockReturnValue(history$)
    const store = createStore((state = {dimensions: {width: 1024, height: 768}}, action) =>
        action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <BudgetHistory username='bob'/>
        </Provider>
    ))
}

const text = () => container.textContent

const columns = () => [...container.querySelectorAll('thead th')].map(({textContent}) => textContent)

const limitRow = label => {
    const row = [...container.querySelectorAll('tbody tr')].find(row => row.firstChild.textContent === label)
    return [...row.children].slice(1).map(({textContent}) => textContent)
}

const limits = values => ({instanceSpending: 1, storageSpending: 1, storageQuota: 1, ...values})

const aRequest = values => ({
    id: 'request-1',
    message: 'More, please',
    previous: limits(),
    requested: limits(),
    assigned: limits(),
    closedBy: 'admin',
    creationTime: '2026-12-01T12:00:00.000Z',
    updateTime: '2026-12-02T12:00:00.000Z',
    ...values
})
