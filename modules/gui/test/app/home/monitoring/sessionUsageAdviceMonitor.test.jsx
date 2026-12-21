import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {event$} from '~/api/ws'
import {SessionUsageAdviceMonitor} from '~/app/home/monitoring/sessionUsageAdviceMonitor'
import {initStore} from '~/store'
import {published$} from '~/widget/notificationPublisher'
import sessionNameStyles from '~/widget/sessionName.module.css'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

// The worker tells a user, once per session, that a running session would fit a cheaper type. The
// notification says it in their own money, and its acknowledgement is what keeps the email away.

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const dismissUsageAdvice = vi.fn()

stubPanelApi(() => ({sessions: {dismissUsageAdvice$: sessionId => dismissUsageAdvice(sessionId)}}))

const LANGUAGE_KEY = 'sepal:language'

const ADVICE = {
    sessionId: 's-1', name: 'crazy-banana', typeName: 'm16', suggestedType: 'M6aXlarge', suggestedTypeName: 'm4',
    pattern: 'oversized', peakCores: 2, peakRamGiB: 6, currentHourlyCost: 0.7704, suggestedHourlyCost: 0.1926,
    wasteRatePerHour: 0.5778,
}

describe('SessionUsageAdviceMonitor', () => {
    let root, container, subscription, notifications, storedLanguage, rendered, restoreStore

    beforeEach(() => {
        storedLanguage = localStorage.getItem(LANGUAGE_KEY)
        localStorage.setItem(LANGUAGE_KEY, 'en')
        restoreStore = initStore(createStore(() => ({dimensions: {width: 1024, height: 768}})))
        dismissUsageAdvice.mockReset()
        dismissUsageAdvice.mockReturnValue(of(null))
        notifications = []
        rendered = []
        subscription = published$.subscribe(notification => notifications.push(notification))
        container = document.body.appendChild(document.createElement('div'))
        root = createRoot(container)
        act(() => root.render(<SessionUsageAdviceMonitor/>))
    })

    afterEach(() => {
        rendered.forEach(({root}) => act(() => root.unmount()))
        act(() => root.unmount())
        container.remove()
        subscription.unsubscribe()
        restoreStore()
        storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
    })

    const show = node => {
        const element = document.body.appendChild(document.createElement('div'))
        const nodeRoot = createRoot(element)
        act(() => nodeRoot.render(node))
        rendered.push({root: nodeRoot})
        return element
    }

    const advise = (data = ADVICE) =>
        act(() => event$.next({type: 'workerSessionUsageAdvice', data}))

    it('says what the session needed and which type would fit, at what saving', () => {
        advise()

        expect(notifications).toHaveLength(1)
        const [notification] = notifications
        expect(show(notification.message).textContent).toBe(
            'Session crazy-bananam16 has needed at most 2 cores and 6 GB since it started'
        )
        const content = show(notification.content(() => {})).textContent
        expect(content).toContain('m4 would fit at $0.19/h instead of $0.77/h, saving $0.58/h')
        expect(content).not.toContain('8-hour')
        expect(content).toContain('Switching means starting a new session, so save your work first')
        expect(notification.timeout).toBe(0)
    })

    it('shows the suggested type as an instance tag, with no name', () => {
        advise()

        const content = show(notifications[0].content(() => {}))

        const tag = content.querySelector(`.${sessionNameStyles.sessionName}`)
        expect(tag.textContent).toBe('m4')
        expect(tag.querySelector(`.${sessionNameStyles.name}`)).toBeNull()
    })

    it('names a session that never ran anything', () => {
        advise({...ADVICE, pattern: 'neverUsed'})

        expect(show(notifications[0].message).textContent).toBe('Nothing has run on session crazy-bananam16 since it started')
    })

    it('Got it acknowledges the advice once', () => {
        advise()
        const [notification] = notifications
        const dismiss = () => notification.onDismiss()

        const content = show(notification.content(dismiss))
        act(() => [...content.querySelectorAll('button')].find(button => button.textContent === 'Got it').click())

        expect(dismissUsageAdvice.mock.calls).toEqual([['s-1']])
    })

    it('dismissing the notification counts as Got it', () => {
        advise()

        act(() => notifications[0].onDismiss())

        expect(dismissUsageAdvice.mock.calls).toEqual([['s-1']])
    })
})
