import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, throwError} from 'rxjs'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {BudgetHistory} from '~/app/home/body/users/budgetHistory'
import styles from '~/app/home/body/users/budgetHistory.module.css'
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
    it('shows a handled request together with the change that answered it', async () => {
        await renderHistory([aRequest({
            message: 'National mosaics',
            previous: limits({instanceSpending: 10}),
            requested: limits({instanceSpending: 50}),
            assigned: limits({instanceSpending: 1234}),
            closedBy: 'admin',
            creationTime: new Date(2026, 11, 12, 9, 30).toISOString(),
            updateTime: new Date(2026, 11, 13, 14, 5).toISOString()
        })])

        const [item, ...others] = items()
        expect(others).toEqual([])
        expect(item.text).toContain('National mosaics')
        expect(item.columns).toEqual(['', 'Previous', 'Requested', 'Assigned'])
        expect(item.limits['Instance spending']).toEqual(['$10', '$50', '$1234'])
        expect(item.text).toMatch(/Requested 12 Dec 2026, 09:30Updated by admin, 13 Dec 2026, 14:05$/)
    })

    it('shows storage space in GB', async () => {
        await renderHistory([aRequest({
            previous: limits({storageQuota: 100}),
            requested: limits({storageQuota: 500}),
            assigned: limits({storageQuota: 400})
        })])

        const [item] = items()
        expect(item.limits['Storage space']).toEqual(['100 GB', '500 GB', '400 GB'])
    })

    it.each([
        {outcome: 'satisfied', previous: 5, requested: 9, assigned: 12},
        {outcome: 'satisfied', previous: 5, requested: 9, assigned: 9},
        {outcome: 'partlySatisfied', previous: 5, requested: 9, assigned: 7},
        {outcome: 'refused', previous: 5, requested: 9, assigned: 5},
        {outcome: 'refused', previous: 5, requested: 9, assigned: 3},
        {outcome: undefined, previous: 5, requested: 5, assigned: 7},
        {outcome: undefined, previous: 5, requested: 5, assigned: 5},
        {outcome: undefined, previous: 5, requested: 5, assigned: 3},
        {outcome: 'satisfied', previous: 9, requested: 5, assigned: 9},
        {outcome: 'satisfied', previous: 9, requested: 5, assigned: 5},
        {outcome: 'refused', previous: 9, requested: 5, assigned: 3}
    ])('shows $assigned as $outcome when asked to go from $previous to $requested', async ({outcome, previous, requested, assigned}) => {
        await renderHistory([aRequest({
            previous: limits({storageSpending: previous}),
            requested: limits({storageSpending: requested}),
            assigned: limits({storageSpending: assigned})
        })])

        const [item] = items()
        expect(item.limits['Storage spending']).toEqual([`$${previous}`, `$${requested}`, `$${assigned}`])
        expect(outcomes()['Storage spending']).toBe(outcome)
    })

    it('shows no outcome for a change made without a request', async () => {
        await renderHistory([aRequest({message: null, requested: null, assigned: limits({storageQuota: 9})})])

        expect(outcomes()).toEqual({})
    })

    it('shows only the limits and the update for a change made without a request', async () => {
        await renderHistory([aRequest({
            message: null,
            previous: limits({instanceSpending: 5}),
            requested: null,
            assigned: limits({instanceSpending: 9})
        })])

        const [item] = items()
        expect(item.text).toMatch(/^PreviousAssigned/)
        expect(item.text).not.toContain('Requested')
        expect(item.columns).toEqual(['', 'Previous', 'Assigned'])
        expect(item.limits['Instance spending']).toEqual(['$5', '$9'])
        expect(item.limits['Storage spending']).toEqual(['$1', '$1'])
    })

    it('leaves out the admin when none was recorded', async () => {
        await renderHistory([aRequest({closedBy: null, updateTime: new Date(2026, 11, 13, 14, 5).toISOString()})])

        expect(text()).toMatch(/Updated 13 Dec 2026, 14:05$/)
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

const items = () => [...container.querySelectorAll('table')].map(table => ({
    text: table.parentElement.textContent,
    columns: texts(table.querySelectorAll('thead th')),
    limits: Object.fromEntries([...table.querySelectorAll('tbody tr')].map(row => {
        const [label, ...amounts] = texts(row.children)
        return [label, amounts]
    }))
}))

// The outcome each coloured amount stands for, by limit.
const outcomes = () => Object.fromEntries([...container.querySelectorAll('tbody tr')].flatMap(row =>
    ['satisfied', 'partlySatisfied', 'refused']
        .filter(outcome => row.lastChild.classList.contains(styles[outcome]))
        .map(outcome => [row.firstChild.textContent, outcome])
))

const texts = elements => [...elements].map(({textContent}) => textContent)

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
