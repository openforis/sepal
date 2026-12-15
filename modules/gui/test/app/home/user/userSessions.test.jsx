// What the sessions panel does around its list: starting a new session through the instance picker, and stopping
// them all, over the real panel, activation, list, picker and confirmation. The user and sessions services answer
// from here.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of, Subject, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import * as sessionMonitor from '~/app/home/monitoring/sessionMonitor'
import {UserSessions} from '~/app/home/user/userSessions'
import * as events from '~/eventPublisher'
import {initStore} from '~/store'
import {msg} from '~/translate'
import * as user from '~/user'
import {ActivationContext} from '~/widget/activation/activationContext'
import {activateIn} from '~/widget/activation/activator'
import buttonStyles from '~/widget/button.module.css'
import crudStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {published$} from '~/widget/notificationPublisher'
import {PortalContainer} from '~/widget/portal'
import sessionNameStyles from '~/widget/sessionName.module.css'
import {pressButton} from '~test/accountsInteraction.test.fixtures'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

import {aSession, useEnglish} from './userSessions.test.fixtures'

useEnglish()

const T3 = {id: 'T3aSmall', name: 't3a.small', tag: 't1', cpuCount: 1, ramGiB: 2, hourlyCost: 0.0204, gpuCount: 0}
const M6 = {id: 'M6aXlarge', name: 'm6a.xlarge', tag: 'm4', cpuCount: 4, ramGiB: 16, hourlyCost: 0.1926, gpuCount: 0}

stubPanelApi(() => ({
    user: {loadCurrentUserReport$: () => of({sessions: [], instanceTypes: [M6, T3]})},
    sessions: {sessionUsage$: () => NEVER, instanceTypeAdvice$: () => of({advice: []})}
}))

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CONTEXT_PATH = ['activation', 'contexts', 'root']
const REFRESH_INTERVAL_MS = 10000

const humbleRobin = aSession({
    id: 's1', name: 'humble-robin', apps: [{path: '/sandbox/jupyter', label: 'Jupyter'}]
})
const lunarOwl = aSession({
    id: 's2', name: 'lunar-owl', instanceType: {...aSession().instanceType, tag: 'm2'}
})

let root, container, restoreStore, startSession, stopSession, refreshSessions, publishError, subscription, notifications

beforeEach(() => {
    startSession = vi.spyOn(user, 'startCurrentUserSession$')
    stopSession = vi.spyOn(user, 'stopCurrentUserSession$')
    refreshSessions = vi.spyOn(sessionMonitor, 'refreshSessions').mockImplementation(() => {})
    publishError = vi.spyOn(events, 'publishError').mockImplementation(() => {})
    notifications = []
    subscription = published$.subscribe(notification => notifications.push(notification))
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    subscription.unsubscribe()
    startSession.mockRestore()
    stopSession.mockRestore()
    refreshSessions.mockRestore()
    publishError.mockRestore()
    vi.useRealTimers()
})

describe('the sessions panel', () => {
    it('lists the sessions', () => {
        render({sessions: [humbleRobin, lunarOwl]})

        expect(document.body.textContent).toContain('Sessions')
        expect(listed()).toEqual(['humble-robin', 'lunar-owl'])
    })

    it('counts the active sessions in the header', () => {
        render({sessions: [humbleRobin, lunarOwl]})

        expect(document.body.textContent).toContain('2 active')
    })

    it('shows no count when no session is active', () => {
        render()

        expect(document.body.textContent).not.toMatch(/\d+ active/)
    })

    it('shows the selected session for editing instead of the list', () => {
        render({sessions: [humbleRobin], selectedSessionId: 's1'})

        expect(document.body.textContent).toContain('humble-robin')
        expect(listed()).toEqual([])
        expect(buttonLabelled('Start')).toBeUndefined()
    })

    it('refreshes the sessions while it is open, as the figures it shows drift', () => {
        vi.useFakeTimers()
        render()

        act(() => vi.advanceTimersByTime(2 * REFRESH_INTERVAL_MS))

        expect(refreshSessions).toHaveBeenCalledTimes(2)
    })

    describe('starting a session', () => {
        it('picks a new instance type, not one for an app', () => {
            render({sessions: [humbleRobin]})

            act(() => buttonLabelled('Start').click())

            expect(document.body.textContent).toContain('Start new instance')
            expect(listed()).toEqual([])
        })

        it('starts a session of the instance type picked, not the one preselected, and returns to the list', () => {
            startSession.mockReturnValue(of({id: 's2'}))
            render({sessions: [humbleRobin]})
            act(() => buttonLabelled('Start').click())

            confirmPicked(M6_OPTION)

            expect(startSession).toHaveBeenCalledWith(M6.id)
            expect(listed()).toEqual(['humble-robin'])
        })

        it('starts nothing when the pick is cancelled', () => {
            render({sessions: [humbleRobin]})
            act(() => buttonLabelled('Start').click())

            act(() => buttonLabelled('Cancel').click())

            expect(startSession).not.toHaveBeenCalled()
            expect(listed()).toEqual(['humble-robin'])
        })

        it('tells the user when the session could not be started', () => {
            const error = new Error('budget exceeded')
            startSession.mockReturnValue(throwError(() => error))
            render()
            act(() => buttonLabelled('Start').click())

            confirmPicked()

            expect(notifications).toEqual([expect.objectContaining({level: 'error', message: 'Could not start session.', error})])
        })

        // No capacity for the type in SEPAL's region, or not offered there: nothing SEPAL can fix, and the user can
        // pick another type or wait.
        it('blames AWS when it cannot provide the instance type', () => {
            startSession.mockReturnValue(throwError(() =>
                ({status: 503, response: {code: 'INSTANCE_UNAVAILABLE', message: 'Insufficient capacity.'}})))
            render()
            act(() => buttonLabelled('Start').click())

            confirmPicked()

            expect(notifications).toEqual([expect.objectContaining({
                level: 'error',
                title: 'Could not start session.',
                message: expect.stringMatching(/^Amazon Web Services \(AWS\) cannot provide this instance type/)
            })])
        })

        it('marks the start button busy while a session is being started', () => {
            startSession.mockReturnValue(NEVER)
            render()
            act(() => buttonLabelled('Start').click())

            confirmPicked()

            expect(buttonLabelled('Start').classList.contains(buttonStyles.busy)).toBe(true)
        })
    })

    describe('stop all', () => {
        it('stops every session once confirmed', () => {
            stopSession.mockReturnValue(of(null))
            render({sessions: [humbleRobin, lunarOwl]})

            act(() => pressButton(stopAllButton()))
            expect(stopSession).not.toHaveBeenCalled()
            act(() => confirmStopAll())

            expect(stopSession.mock.calls).toEqual([[humbleRobin], [lunarOwl]])
            expect(notifications).toEqual([])
        })

        // The confirmation is the last thing between a user and instances they cannot get back.
        it('asks first, naming each instance and what runs on it', () => {
            render({sessions: [humbleRobin, lunarOwl]})

            act(() => pressButton(stopAllButton()))

            expect(document.body.textContent).toContain('You are stopping all your instances (2).')
            expect([...document.querySelectorAll('li')].map(instance)).toEqual([
                {tag: ['humble-robin', 't1'], running: '— Jupyter'},
                {tag: ['lunar-owl', 'm2'], running: ''}
            ])
        })

        it('keeps stopping the others when one fails, and says so once', () => {
            const error = new Error('gone')
            stopSession
                .mockReturnValueOnce(throwError(() => error))
                .mockReturnValueOnce(of(null))
            render({sessions: [humbleRobin, lunarOwl]})
            act(() => pressButton(stopAllButton()))

            act(() => confirmStopAll())

            expect(stopSession).toHaveBeenCalledWith(lunarOwl)
            expect(notifications).toEqual([expect.objectContaining({level: 'error', message: 'Could not stop all sessions.', error})])
        })

        it('is disabled when there is nothing to stop', () => {
            render()

            expect(stopAllButton().disabled).toBe(true)
        })

        // Nothing on an instance that is on its way out may be used.
        it('is busy, and disables every session, while the sessions are being stopped', () => {
            stopSession.mockReturnValue(new Subject())
            render({sessions: [humbleRobin, lunarOwl]})
            act(() => pressButton(stopAllButton()))

            act(() => confirmStopAll())

            expect(stopAllButton().classList.contains(buttonStyles.busy)).toBe(true)
            expect(rowStopButtons().map(button => button.disabled)).toEqual([true, true])
        })
    })
})

const render = ({sessions = [], selectedSessionId} = {}) => {
    const store = createStore(
        (state = {
            dimensions: {width: 1024, height: 768},
            user: {currentUserReport: {sessions}},
            ui: {selectedSessionId}
        }, action) => action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <ActivationContext id='root'>
                    <UserSessions/>
                </ActivationContext>
            </EventShield>
        </Provider>
    ))
    act(() => {
        expect(activateIn(CONTEXT_PATH, 'userSessions')).toBe(true)
    })
}

const listed = () => [...document.querySelectorAll(`.${crudStyles.title}`)]
    .map(title => title.querySelector(`.${sessionNameStyles.name}`).textContent)

const buttons = () => [...document.querySelectorAll('button')]

const buttonLabelled = label => buttons().find(button => button.textContent === label)

const stopAllButton = () => buttonLabelled(msg('user.userSession.stopAll.label'))

// The confirmation's button carries the same label as the one that asked for it, and comes after it.
const confirmStopAll = () => buttons().filter(button => button.textContent === msg('user.userSession.stopAll.label')).at(-1).click()

const T3_OPTION = 't11 CPU · 2 GB · $0.02/h'
const M6_OPTION = 'm44 CPU · 16 GB · $0.19/h'

// The dialog's choice is made explicitly, rather than left to what it preselects.
const pickInstanceType = optionText => {
    act(() => document.querySelector('[class*=inputContainer]').dispatchEvent(new MouseEvent('click', {bubbles: true})))
    const option = [...document.querySelectorAll('#defaultPortalContainer [data-hook=option]')]
        .find(({textContent}) => textContent === optionText)
    act(() => option.dispatchEvent(new MouseEvent('click', {bubbles: true})))
}

const confirmPicked = (optionText = T3_OPTION) => {
    pickInstanceType(optionText)
    act(() => buttonLabelled('Confirm').click())
}

const rowStopButtons = () => buttons().filter(button => button.closest(`.${crudStyles.container}`)
    && button.querySelector('svg[data-icon="trash"], svg[data-icon="spinner"]'))

const instance = li => {
    const tag = [...li.querySelectorAll(`.${sessionNameStyles.name}, .${sessionNameStyles.type}`)].map(({textContent}) => textContent)
    return {tag, running: li.textContent.replace(tag.join(''), '').trim()}
}
