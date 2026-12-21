import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {UserBrowser} from '~/app/home/body/users/userBrowser'
import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubFastListLayout} from '~test/fastListLayout.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The users section over a real store, list and rows, with the services answering from here.

stubMessages(key => key)
stubFastListLayout()

const budget = {instanceSpending: 1, storageSpending: 1, storageQuota: 1}
const current = {instanceSpending: 0, storageSpending: 0, storageQuota: 0}

let budgetDownstream$, budgetUpstream$, root, container, restoreStore

stubPanelApi(() => ({
    user: {
        getUserList$: () => of([aUser('bob')]),
        getBudgetReport$: () => of({bob: {budget, current, budgetUpdateRequest: null}}),
        ws: () => ({downstream$: NEVER, upstream$: new Subject()})
    },
    storage: {getMostRecentEvents$: () => of({})},
    budget: {ws: () => ({downstream$: budgetDownstream$, upstream$: budgetUpstream$})}
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

beforeEach(() => {
    vi.useFakeTimers()
    budgetDownstream$ = new Subject()
    budgetUpstream$ = new Subject()
})

afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    restoreStore()
    vi.useRealTimers()
})

describe('the user list', () => {
    it('flags a budget request as it is submitted', async () => {
        await render()
        expect(requestFlag()).toBeNull()

        await act(async () => budgetDownstream$.next({data: {userBudget: {
            username: 'bob',
            quota: {budget, current, budgetUpdateRequest: {message: 'More, please', ...budget}}
        }}}))

        expect(requestFlag()).not.toBeNull()
    })

    it('asks the budget module for the changes of all users once connected', async () => {
        const sent = []
        budgetUpstream$.subscribe(message => sent.push(message))
        await render()

        await act(async () => budgetDownstream$.next({ready: true}))

        expect(sent).toEqual([{watchUsers: true}])
    })
})

const render = async () => {
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}, user: {currentUser: {username: 'admin'}}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <PortalContext id='usersSectionPortalContainer'>
                    <PortalContainer id='usersSectionPortalContainer'/>
                    <UserBrowser/>
                </PortalContext>
            </EventShield>
        </Provider>
    ))
    await act(async () => vi.advanceTimersByTime(1000))
    expect(document.body.textContent).toContain('bob')
}

const requestFlag = () => document.querySelector('svg[data-icon="envelope"]')

const aUser = username => ({
    id: 1, username, name: 'A User', email: `${username}@example.org`, status: 'ACTIVE', revision: 1,
    updateTime: '2026-12-01T12:00:00.000Z'
})
