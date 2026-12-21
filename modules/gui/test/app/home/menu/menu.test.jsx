import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {MemoryRouter} from 'react-router'
import {legacy_createStore as createStore} from 'redux'
import {Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {Menu} from '~/app/home/menu/menu'
import styles from '~/app/home/menu/menu.module.css'
import {initStore} from '~/store'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let downstream$, root, container, restoreStore

stubPanelApi(() => ({budget: {ws: () => ({downstream$, upstream$: new Subject()})}}))

beforeEach(() => {
    downstream$ = new Subject()
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
})

describe('the users button', () => {
    it('shows how many budget requests are pending, as the budget module reports it', () => {
        render({admin: true})
        expect(badge()).toBe('')

        receive({spending: {}, budgetUpdateRequest: null, pendingBudgetRequests: 2})
        expect(badge()).toBe('2')

        receive({pendingBudgetRequests: 1})
        expect(badge()).toBe('1')

        receive({pendingBudgetRequests: 0})
        expect(badge()).toBe('')
    })

    it('ignores the other messages of the budget module', () => {
        render({admin: true})
        receive({pendingBudgetRequests: 2})

        act(() => downstream$.next({ready: true}))
        receive({spending: {}, budgetUpdateRequest: null})

        expect(badge()).toBe('2')
    })

    it.each([
        {pendingBudgetRequests: 99, shown: '99'},
        {pendingBudgetRequests: 100, shown: '99+'}
    ])('shows $pendingBudgetRequests as $shown', ({pendingBudgetRequests, shown}) => {
        render({admin: true})

        receive({pendingBudgetRequests})

        expect(badge()).toBe(shown)
    })

    it('is not offered to other users', () => {
        render({admin: false})

        expect(usersButton()).toBeNull()
        expect(downstream$.observed).toBe(false)
    })
})

const render = ({admin}) => {
    const state = {
        dimensions: {width: 1024, height: 768},
        user: {currentUser: {username: 'someone', admin}}
    }
    const store = createStore(() => state)
    restoreStore = initStore(store)
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <MemoryRouter>
                <Menu/>
            </MemoryRouter>
        </Provider>
    ))
}

const receive = data => act(() => downstream$.next({data}))

const badge = () => container.textContent

const usersButton = () => container.querySelector(`.${styles.users}`)
