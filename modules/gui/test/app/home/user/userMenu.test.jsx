// The user menu in the footer, over the real select, activators' props, store and selectors. The activator is passed
// in the way withActivators would inject it.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {UserMenuButton} from '~/app/home/user/userMenu'
import {initStore} from '~/store'
import * as user from '~/user'
import {ActivationContext} from '~/widget/activation/activationContext'
import buttonStyles from '~/widget/button.module.css'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000

let root, container, restoreStore, logout

const LANGUAGE_KEY = 'sepal:language'

let storedLanguage

beforeEach(() => {
    storedLanguage = localStorage.getItem(LANGUAGE_KEY)
    logout = vi.spyOn(user, 'logout$').mockReturnValue(of(null))
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    logout.mockRestore()
    storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
})

describe('the user menu', () => {
    it('is labelled with the username and offers user details, password, Google account, SSH keys, theme and language, then logout', () => {
        render()

        expect(menuButton().textContent).toContain('alice')
        act(() => menuButton().click())

        expect(optionLabels()).toEqual([
            'user.userDetails.title', 'user.changePassword.label', 'user.googleAccount.label', 'user.sshKeys.label',
            '—', 'theme.label', 'language.label',
            '—', 'home.sections.logout'
        ])
    })

    it('offers the theme and language selectors as popups of their entries', () => {
        render()
        act(() => menuButton().click())

        expect(popupButtons('theme.label')).toEqual(['moon', 'sun', 'circle-half-stroke'])
        expect(popupButtons('language.label')).toEqual(['en', 'es', 'fr'])
    })

    it('logs the user out from its last entry', () => {
        render()
        act(() => menuButton().click())

        act(() => option('home.sections.logout').click())

        expect(logout).toHaveBeenCalled()
    })

    it('opens the panel of the selected entry, and only that one', () => {
        const activatables = allActivatable()
        render({activatables})
        act(() => menuButton().click())

        act(() => option('user.sshKeys.label').click())

        expect(activatables.sshKeys.activate).toHaveBeenCalled()
        expect(activatables.userDetails.activate).not.toHaveBeenCalled()
        expect(activatables.changePassword.activate).not.toHaveBeenCalled()
        expect(activatables.googleAccount.activate).not.toHaveBeenCalled()
    })

    it('does not open the panel of an entry that cannot be opened', () => {
        const activatables = {...allActivatable(), googleAccount: anActivatable({canActivate: false})}
        render({activatables})
        act(() => menuButton().click())

        act(() => option('user.googleAccount.label').click())

        expect(activatables.googleAccount.activate).not.toHaveBeenCalled()
        expect(selectableLabels()).not.toContain('user.googleAccount.label')
        expect(selectableLabels()).toContain('user.changePassword.label')
    })

    it.each([
        {account: 'connected to their Google account', googleAccount: true, icon: 'google'},
        {account: 'not connected to a Google account', googleAccount: false, icon: 'user'}
    ])('shows the $icon icon for a user $account', ({googleAccount, icon}) => {
        render({googleAccount})

        expect(menuIcon()).toBe(icon)
    })

    it('carries the hint that points users at it', () => {
        render({hint: true})

        expect(menuButton().classList.contains(buttonStyles.hint)).toBe(true)
    })
})

const render = ({activatables = allActivatable(), googleAccount = false, hint = false} = {}) => {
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
                    <UserMenuButton username='alice' googleAccount={googleAccount} hint={hint} activator={{activatables}}/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
}

const anActivatable = ({canActivate = true} = {}) => ({canActivate, activate: vi.fn()})

const allActivatable = () => ({
    userDetails: anActivatable(),
    changePassword: anActivatable(),
    googleAccount: anActivatable({canActivate: false}),
    sshKeys: anActivatable()
})

const menuButton = () => container.querySelector('button')

const menuIcon = () => menuButton().querySelector('svg').dataset.icon

const entries = () => [...document.querySelectorAll('li')]

const optionLabels = () => entries().map(entry => entry.textContent || '—')

const selectableLabels = () => entries()
    .filter(entry => entry.querySelector('[data-hook="option"]'))
    .map(entry => entry.textContent)

const option = label => entries().find(entry => entry.textContent === label).firstChild

const popupButtons = label => {
    vi.useFakeTimers()
    try {
        const entry = option(label)
        act(() => entry.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        const buttons = [...document.querySelectorAll('.rc-tooltip:not(.rc-tooltip-hidden) .rc-tooltip-inner button')]
            .map(button => button.textContent || button.querySelector('svg').dataset.icon)
        act(() => entry.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS))
        return buttons
    } finally {
        vi.useRealTimers()
    }
}
