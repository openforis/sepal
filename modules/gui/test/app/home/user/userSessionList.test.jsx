// What the session list renders for each session and what it does with one, over the real store, rows, tooltips and
// stop confirmation. The services that start and stop sessions answer from here.

import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {NEVER, of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {UserSessionList} from '~/app/home/user/userSessionList'
import styles from '~/app/home/user/userSessionList.module.css'
import * as clipboard from '~/clipboard'
import {initStore} from '~/store'
import lookStyles from '~/style/look.module.css'
import {msg} from '~/translate'
import * as user from '~/user'
import confirmStyles from '~/widget/confirm.module.css'
import crudStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import listItemStyles from '~/widget/listItem.module.css'
import {PortalContainer} from '~/widget/portal'
import sessionNameStyles from '~/widget/sessionName.module.css'
import {pressButton} from '~test/accountsInteraction.test.fixtures'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

import {aSession, useEnglish} from './userSessions.test.fixtures'

useEnglish()

const sessions = {stopUserSession$: vi.fn(), sessionUsage$: () => NEVER}

stubPanelApi(() => ({sessions: {stopUserSession$: session => sessions.stopUserSession$(session), sessionUsage$: () => sessions.sessionUsage$()}}))

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000

let root, container, restoreStore, stopCurrentUserSession, copyToClipboard

beforeEach(() => {
    sessions.stopUserSession$.mockReset()
    stopCurrentUserSession = vi.spyOn(user, 'stopCurrentUserSession$')
    copyToClipboard = vi.spyOn(clipboard, 'copyToClipboard').mockResolvedValue(true)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    stopCurrentUserSession.mockRestore()
    copyToClipboard.mockRestore()
    vi.useRealTimers()
})

describe('the session list', () => {
    // Titled by the name the expiry notification, the email and its management page show, with no list number, which
    // is the SSH menu's business.
    it('titles each instance by its name and type', () => {
        render([
            aSession({id: 's1', name: 'humble-robin'}),
            aSession({id: 's2', name: 'lunar-owl', instanceType: {...aSession().instanceType, tag: 'm4'}})
        ])

        expect(rows().map(row => tagParts(sessionTag(row)))).toEqual([['humble-robin', 't1'], ['lunar-owl', 'm4']])
    })

    it('titles a session with no name by its type alone', () => {
        render([aSession({name: null})])

        expect(tagParts(sessionTag(rows()[0]))).toEqual(['t1'])
    })

    it('sizes and prices the instance, without what only helps choosing one, in the tooltip of its name', () => {
        const instanceType = {...aSession().instanceType, ssdGB: 250, performance: 3}
        render([aSession({instanceType})])

        const tooltip = hovered(sessionTag(rows()[0]), inner => inner.textContent)

        expect(tooltip).toBe('1 CPU · 2 GB · $0.02/h')
    })

    it('reports the sampled usage and the cost so far under the row', () => {
        render([aSession({expiry: null})])

        expect(stats(rows()[0])).toEqual([
            ['CPU', '12%'],
            ['GPU', '—'],
            ['RAM', '35%'],
            ['NET', '1.23 kB/s'],
            ['Cost', '$0.04'],
            ['Keep alive until', '—'],
            ['Stops at', '—']
        ])
    })

    // The strips line up from one session to the next only if none of them drops a column.
    it('keeps every column, with a dash for what a session has no value for', () => {
        render([aSession({usage: null, expiry: null})])

        expect(stats(rows()[0])).toEqual([
            ['CPU', '—'],
            ['GPU', '—'],
            ['RAM', '—'],
            ['NET', '—'],
            ['Cost', '$0.04'],
            ['Keep alive until', '—'],
            ['Stops at', '—']
        ])
    })

    it('points from the current type to the cheaper one the usage advice found', () => {
        render([advisedSession()])

        expect(rows()[0].title.textContent).toBe('humble-robinm4t1')
        expect(suggestion(rows()[0]).querySelector('svg[data-icon="arrow-right"]')).not.toBeNull()
        expect(tagParts(suggestion(rows()[0]).querySelector(`.${sessionNameStyles.sessionName}`))).toEqual(['t1'])
    })

    it('prices both types in the tooltip of a warning icon', () => {
        render([advisedSession()])

        const tooltip = hovered(warningIcon(rows()[0]), inner => inner.textContent)

        expect(tooltip).toBe('t1 would fit at $0.02/h instead of $0.19/h')
    })

    it('points nowhere without advice', () => {
        render([aSession({name: 'humble-robin'})])

        expect(rows()[0].title.textContent).toBe('humble-robint1')
    })

    it('reports the GPU of a GPU instance', () => {
        render([aSession({
            instanceType: {name: 'g5.xlarge', tag: 'g4', cpuCount: 4, gpuCount: 1, ramGiB: 16, hourlyCost: 1.123},
            usage: {cpuPct: 12.4, ramPct: 34.6, gpuPct: 80, netBytesPerS: 1234}
        })])

        expect(stat(rows()[0], 'GPU')).toBe('80%')
    })

    it('shows the deadline as a time and a distance', () => {
        render([aSession({expiry: expiry({timeoutTime: new Date(Date.now() + 2 * HOUR).toISOString()})})])

        expect(stat(rows()[0], 'Keep alive until')).toMatch(/^\d{1,2}:\d{2} (AM|PM) \(in 2 hours\)$/)
    })

    // "2 minutes ago" would read as a keep-alive still running; the instance is up for stopping.
    it('says the deadline has expired once it has passed', () => {
        render([aSession({expiry: expiry({timeoutTime: new Date(Date.now() - 2 * MINUTE).toISOString()})})])

        expect(stat(rows()[0], 'Keep alive until')).toMatch(/^\d{1,2}:\d{2} (AM|PM) \(expired\)$/)
    })

    it('adds the close time once a notified session is under enforcement', () => {
        render([aSession({expiry: expiry({state: 'NOTIFIED', closeTime: '2026-08-17T10:23:00.000Z'})})])

        expect(stat(rows()[0], 'Stops at')).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/)
    })

    it('shows no close time in notify mode, where nothing will close the session', () => {
        render([aSession({expiry: expiry({state: 'NOTIFIED', closeTime: null})})])

        expect(stat(rows()[0], 'Stops at')).toBe('—')
    })

    it('names the apps on the row, and says nothing about terminal sessions', () => {
        render([aSession({
            apps: [{path: '/sandbox/jupyter', label: 'Jupyter'}, {path: '/sandbox/shiny/foo', label: null}],
            terminals: 2
        })])

        expect(rows()[0].description.textContent).toBe('Jupyter · /sandbox/shiny/foo')
        expect(container.textContent).not.toContain('Terminal sessions')
    })

    it('shows nothing at all for a session running only terminals', () => {
        render([aSession({terminals: 1})])

        expect(rows()[0].description).toBeUndefined()
        expect(container.textContent).not.toContain('Terminal sessions')
    })

    // ListItem makes an expansion inert to the pointer unless told otherwise, and the usage chart's keys under the row
    // are buttons.
    it('lets what is under the row be clicked', () => {
        render([aSession()])

        expect(rows()[0].expansion.classList.contains(lookStyles.interactive)).toBe(true)
    })

    describe('copying the SSH login', () => {
        // The report builds the login: the gateway's address is configuration the GUI does not have.
        it('copies the login the report gives for the instance', async () => {
            render([aSession({sshLogin: 'alice+humble-robin@ssh.sepal.io'})])

            await act(async () => buttonWithIcon(rows()[0].element, 'copy').click())

            expect(copyToClipboard).toHaveBeenCalledWith('alice+humble-robin@ssh.sepal.io', expect.anything())
        })

        it('is disabled when the report gives none', () => {
            render([aSession({sshLogin: null})])

            expect(buttonWithIcon(rows()[0].element, 'copy').disabled).toBe(true)
        })
    })

    describe('stopping', () => {
        // The confirmation is the last thing between a user and an instance they cannot get back, so it says which
        // one, by the name the list, the SSH menu and the expiry notification all use.
        it('names the session in the confirmation', () => {
            render([aSession({name: 'humble-robin'})])

            confirmStop(rows()[0])

            expect(confirmation().textContent).toMatch(/^You are stopping session .+[^.]$/)
            expect(tagParts(confirmation().querySelector('span'))).toEqual(['humble-robin', 't1'])
        })

        it('still names it when warning about what is running on it', () => {
            render([aSession({name: 'humble-robin', apps: [{path: '/sandbox/jupyter', label: 'Jupyter'}]})])

            confirmStop(rows()[0])

            expect(tagParts(confirmation().querySelector('span'))).toEqual(['humble-robin', 't1'])
            expect(confirmation().textContent).toContain('will be closed')
            expect(document.body.textContent).toContain('Jupyter')
        })

        it('falls back to the type when confirming a session with no name', () => {
            render([aSession({name: null})])

            confirmStop(rows()[0])

            expect(tagParts(confirmation().querySelector('span'))).toEqual(['t1'])
        })

        it('stops the current user\'s own session once confirmed', () => {
            const own = aSession()
            stopCurrentUserSession.mockReturnValue(of(null))
            const onStopped = vi.fn()
            render([own], {onStopped})

            confirmStop(rows()[0])
            expect(stopCurrentUserSession).not.toHaveBeenCalled()
            act(() => proceedButton().click())

            expect(stopCurrentUserSession).toHaveBeenCalledWith(own)
            expect(onStopped).toHaveBeenCalledWith(own)
        })

        // Stopping takes as long as the worker takes to answer, and the row only leaves the list on that answer;
        // until then nothing on it may be clicked again, and the stop button says it is busy.
        it('disables the row being stopped, and leaves the other sessions active', () => {
            stopCurrentUserSession.mockReturnValue(NEVER)
            render([aSession({id: 's1'}), aSession({id: 's2'})])
            const [stopping, other] = rows()

            confirmStop(stopping)
            act(() => proceedButton().click())

            expect(buttonStates(rows()[0])).toEqual({edit: true, copy: true, stop: true})
            expect(buttonStates(rows()[1])).toEqual({edit: false, copy: false, stop: false})
            expect(other.element.isConnected).toBe(true)
        })

        it('disables every session while they are all being stopped', () => {
            render([aSession({id: 's1'}), aSession({id: 's2'})], {stoppingAll: true})

            expect(rows().map(buttonStates)).toEqual([
                {edit: true, copy: true, stop: true},
                {edit: true, copy: true, stop: true}
            ])
        })
    })

    describe('of every user', () => {
        it('names the user of each instance before its name', () => {
            render([aSession({username: 'alice', name: 'humble-robin'})], {global: true})

            const [name, tag] = rows()[0].title.querySelector(':scope > div').children
            expect([name.textContent, tagParts(tag)]).toEqual(['alice', ['humble-robin', 't1']])
        })

        // The keep-alive and the SSH login belong to the instance's user.
        it('offers neither editing nor the SSH login', () => {
            render([aSession()], {global: true})

            expect(buttonWithIcon(rows()[0].element, 'pen-to-square')).toBeUndefined()
            expect(buttonWithIcon(rows()[0].element, 'copy')).toBeUndefined()
        })

        it('stops a session as its user\'s, and says when it has', () => {
            const alices = aSession({username: 'alice'})
            sessions.stopUserSession$.mockReturnValue(of(null))
            const onStopped = vi.fn()
            render([alices], {global: true, onStopped})

            confirmStop(rows()[0])
            act(() => proceedButton().click())

            expect(sessions.stopUserSession$).toHaveBeenCalledWith(alices)
            expect(stopCurrentUserSession).not.toHaveBeenCalled()
            expect(onStopped).toHaveBeenCalledWith(alices)
        })
    })
})

const render = (list, {global, stoppingAll, onStopped} = {}) => {
    const store = createStore(
        (state = {dimensions: {width: 1024, height: 768}, user: {currentUserReport: {sessions: list}}}, action) =>
            action.reduce ? action.reduce(state) : state
    )
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <UserSessionList global={global} sessions={list} stoppingAll={stoppingAll} onStopped={onStopped}/>
            </EventShield>
        </Provider>
    ))
}

const advisedSession = () => aSession({
    name: 'humble-robin',
    instanceType: {...aSession().instanceType, name: 'm6a.xlarge', tag: 'm4', hourlyCost: 0.1926},
    advice: {state: 'NOTIFIED', suggestedType: {id: 'T3aSmall', tag: 't1', hourlyCost: 0.0204}, currentHourlyCost: 0.1926},
})

// The session's own tag: the first in its title, before any usage advice.
const sessionTag = row => row.title.querySelector(`.${sessionNameStyles.sessionName}`)

const suggestion = row => row.title.querySelector(`.${styles.advice}`)

const warningIcon = row => suggestion(row).querySelector('svg[data-icon="triangle-exclamation"]')

const expiry = overrides => ({state: 'NONE', timeoutTime: '2026-08-17T09:22:26.000Z', notifiedTime: null, closeTime: null, ...overrides})

// A row is the item's crud element together with the expansion under it.
const rows = () => [...container.querySelectorAll(`.${crudStyles.container}`)].map((element, index) => ({
    element,
    title: element.querySelector(`.${crudStyles.title}`),
    description: element.querySelector(`.${crudStyles.description}`) ?? undefined,
    expansion: container.querySelectorAll(`.${listItemStyles.expansion}`)[index]
}))

const stats = row => [...row.expansion.querySelectorAll(`.${styles.stat}`)]
    .map(stat => [stat.querySelector(`.${styles.label}`).textContent, stat.lastChild.textContent])

const stat = (row, label) => stats(row).find(([statLabel]) => statLabel === label)[1]

// The session tag's parts in reading order: the name, then the type.
const tagParts = tag => [...tag.querySelectorAll(`.${sessionNameStyles.name}, .${sessionNameStyles.type}`)].map(({textContent}) => textContent)

const buttonWithIcon = (element, icon) =>
    [...element.querySelectorAll('button')].find(button => button.querySelector(`svg[data-icon="${icon}"]`))

const buttonStates = row => ({
    edit: buttonWithIcon(row.element, 'pen-to-square').disabled,
    copy: buttonWithIcon(row.element, 'copy').disabled,
    stop: (buttonWithIcon(row.element, 'spinner') ?? buttonWithIcon(row.element, 'trash')).disabled
})

const confirmStop = row => act(() => pressButton(buttonWithIcon(row.element, 'trash')))

const confirmation = () => document.querySelector(`.${confirmStyles.message}`)

const proceedButton = () => [...document.querySelectorAll('button')].find(button => button.textContent === msg('widget.safetyButton.label'))

// What the tooltip of `element` shows while it is hovered, read by `read`.
const hovered = (element, read) => {
    vi.useFakeTimers()
    try {
        act(() => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        const result = read(document.querySelector('.rc-tooltip:not(.rc-tooltip-hidden) .rc-tooltip-inner'))
        act(() => element.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
        act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS))
        return result
    } finally {
        vi.useRealTimers()
    }
}
