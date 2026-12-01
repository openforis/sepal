import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {isolatePreviousUsername} from '~/previousUsername.test.fixtures'
import {initStore} from '~/store'
import {stubMessages} from '~/stubMessages.test.fixtures'
import {published$} from '~/widget/notificationPublisher'

import {LoginSessionMonitor} from './loginSessionMonitor'

// The gateway sends this event to the tabs of a login session it has just replaced or destroyed
// (a password reset in another tab, a logout, an admin lock). The tab must not linger on a page it
// is no longer authorized for: it reloads, and lands wherever the browser's current cookie says.
// When that is another account, the user is told, since nothing in this tab asked for it.

// The real module opens a live WebSocket as soon as it is imported.
const {event$} = await vi.hoisted(async () => {
    const {Subject} = await import('rxjs')
    return {event$: new Subject()}
})
vi.mock('~/api/ws', () => ({event$}))

stubMessages((key, values) => `${key} ${JSON.stringify(values)}`)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

isolatePreviousUsername()

describe('LoginSessionMonitor', () => {
    let root, container, replace, location, restoreStore, subscription, notifications

    const mount = (username = 'alice') => {
        restoreStore?.()
        restoreStore = initStore(createStore(() => ({user: {currentUser: {username}}})))
        container = document.body.appendChild(document.createElement('div'))
        root = createRoot(container)
        act(() => root.render(<LoginSessionMonitor/>))
    }

    const unmount = () => {
        act(() => root.unmount())
        container.remove()
    }

    beforeEach(() => {
        replace = vi.fn()
        location = vi.spyOn(window, 'location', 'get').mockReturnValue({replace})
        notifications = []
        subscription = published$.subscribe(notification => notifications.push(notification))
    })

    afterEach(() => {
        unmount()
        restoreStore()
        restoreStore = null
        subscription.unsubscribe()
        location.mockRestore()
    })

    describe('when the login session is invalidated', () => {
        it('reloads the app', () => {
            mount()

            act(() => event$.next({type: 'loginSessionInvalidated'}))

            expect(replace).toHaveBeenCalledWith('/')
        })

        it('leaves the tab a note of who it was logged in as when another user logged in on its session', () => {
            mount()

            act(() => event$.next({type: 'loginSessionInvalidated', data: {reason: 'replaced'}}))

            expect(window.sessionStorage.getItem('loginSession.previousUsername')).toBe('alice')
        })

        it('leaves no note when the session simply ended, as on a logout in another window', () => {
            mount()

            act(() => event$.next({type: 'loginSessionInvalidated', data: {reason: 'logout'}}))

            expect(replace).toHaveBeenCalledWith('/')
            expect(window.sessionStorage.getItem('loginSession.previousUsername')).toBeNull()
        })

        it('ignores other events', () => {
            mount()

            act(() => event$.next({type: 'clientVersionMismatch'}))

            expect(replace).not.toHaveBeenCalled()
        })
    })

    describe('after the reload', () => {
        it('tells the user when the tab is now logged in as another account', () => {
            window.sessionStorage.setItem('loginSession.previousUsername', 'alice')

            mount('bob')

            expect(notifications).toEqual([
                expect.objectContaining({message: 'home.loginSession.switched {"username":"bob"}', timeout: 0})
            ])
        })

        it('replaces an earlier message rather than stacking a second one', () => {
            window.sessionStorage.setItem('loginSession.previousUsername', 'alice')
            mount('bob')
            unmount()
            window.sessionStorage.setItem('loginSession.previousUsername', 'bob')

            mount('carol')

            const [first, second] = notifications
            expect(second.message).toContain('carol')
            expect(second.id).toBe(first.id)
        })

        it('consumes the note, so a later reload says nothing', () => {
            window.sessionStorage.setItem('loginSession.previousUsername', 'alice')

            mount('bob')

            expect(window.sessionStorage.getItem('loginSession.previousUsername')).toBeNull()
        })

        it('says nothing when the tab is logged in as the same account', () => {
            window.sessionStorage.setItem('loginSession.previousUsername', 'alice')

            mount()

            expect(notifications).toEqual([])
        })

        it('says nothing without a note', () => {
            mount()

            expect(notifications).toEqual([])
        })
    })
})
