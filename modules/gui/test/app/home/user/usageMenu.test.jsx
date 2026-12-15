// The usage menu in the footer, over the real select, store and activation context. The activator is passed in the
// way withActivators would inject it.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import * as budgetMonitor from '~/app/home/monitoring/budgetMonitor'
import * as sessionMonitor from '~/app/home/monitoring/sessionMonitor'
import {UsageMenuButton} from '~/app/home/user/usageMenu'
import {initStore} from '~/store'
import {ActivationContext} from '~/widget/activation/activationContext'
import buttonStyles from '~/widget/button.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, restoreStore, refreshBudget, refreshSessions

beforeEach(() => {
    refreshBudget = vi.spyOn(budgetMonitor, 'refreshBudget').mockImplementation(() => {})
    refreshSessions = vi.spyOn(sessionMonitor, 'refreshSessions').mockImplementation(() => {})
})

afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    refreshBudget.mockRestore()
    refreshSessions.mockRestore()
})

describe('the usage menu', () => {
    it('is labelled with the spending it is given and offers the usage and the sessions', () => {
        render({label: '$1.23/h'})

        expect(menuButton().textContent).toContain('$1.23/h')
        act(() => menuButton().click())

        expect(optionLabels()).toEqual(['user.report.title', 'user.report.sessions.title'])
    })

    it('offers the global usage first, set apart, when its panel is there, as it is for admins', () => {
        const activatables = {...allActivatable(), globalUsage: anActivatable()}
        render({activatables})
        act(() => menuButton().click())

        expect(optionLabels()).toEqual(['user.report.globalUsage', '—', 'user.report.title', 'user.report.sessions.title'])

        act(() => option('user.report.globalUsage').click())

        expect(activatables.globalUsage.activate).toHaveBeenCalled()
        expect(activatables.userReport.activate).not.toHaveBeenCalled()
    })

    it('sets the global sessions apart with the global usage, when their panel is there', () => {
        const activatables = {...allActivatable(), globalUsage: anActivatable(), globalSessions: anActivatable()}
        render({activatables})
        act(() => menuButton().click())

        expect(optionLabels()).toEqual([
            'user.report.globalUsage', 'user.report.globalSessions', '—', 'user.report.title', 'user.report.sessions.title'
        ])

        act(() => option('user.report.globalSessions').click())

        expect(activatables.globalSessions.activate).toHaveBeenCalled()
        expect(activatables.userSessions.activate).not.toHaveBeenCalled()
    })

    it('opens the panel of the selected entry, and only that one', () => {
        const activatables = allActivatable()
        render({activatables})
        act(() => menuButton().click())

        act(() => option('user.report.sessions.title').click())

        expect(activatables.userSessions.activate).toHaveBeenCalled()
        expect(activatables.userReport.activate).not.toHaveBeenCalled()
    })

    it('refreshes budget and sessions when a panel opens', () => {
        render()
        act(() => menuButton().click())

        act(() => option('user.report.sessions.title').click())

        expect(refreshBudget).toHaveBeenCalled()
        expect(refreshSessions).toHaveBeenCalled()
    })

    it('does not open the panel of an entry that cannot be opened', () => {
        const activatables = {...allActivatable(), userSessions: anActivatable({canActivate: false})}
        render({activatables})
        act(() => menuButton().click())

        act(() => option('user.report.sessions.title').click())

        expect(activatables.userSessions.activate).not.toHaveBeenCalled()
        expect(selectableLabels()).toEqual(['user.report.title'])
    })

    it('does not open the sessions of a user over budget, who can start none', () => {
        const activatables = allActivatable()
        render({activatables, budgetExceeded: true})
        act(() => menuButton().click())

        act(() => option('user.report.sessions.title').click())

        expect(activatables.userSessions.activate).not.toHaveBeenCalled()
        expect(selectableLabels()).toEqual(['user.report.title'])
    })

    it('carries the hint that points users at it', () => {
        render({hint: true})

        expect(menuButton().classList.contains(buttonStyles.hint)).toBe(true)
    })

    it('carries the budget styling it is given', () => {
        render({className: 'budgetWarning'})

        expect(menuButton().classList.contains('budgetWarning')).toBe(true)
    })
})

const render = ({activatables = allActivatable(), label = '$0.02/h', className, hint = false, budgetExceeded = false} = {}) => {
    const store = createStore((state = {dimensions: {width: 1024, height: 768}}) => state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <ActivationContext id='root'>
                    <UsageMenuButton label={label} className={className} hint={hint} budgetExceeded={budgetExceeded} activator={{activatables}}/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
}

const anActivatable = ({canActivate = true} = {}) => ({canActivate, activate: vi.fn()})

const allActivatable = () => ({
    userReport: anActivatable(),
    userSessions: anActivatable()
})

const menuButton = () => container.querySelector('button')

const entries = () => [...document.querySelectorAll('li')]

const optionLabels = () => entries().map(entry => entry.textContent || '—')

const selectableLabels = () => entries()
    .filter(entry => entry.querySelector('[data-hook="option"]'))
    .map(entry => entry.textContent)

const option = label => entries().find(entry => entry.textContent === label).firstChild
