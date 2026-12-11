import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {currentStore, initStore} from '~/store'
import {DEFAULT_PORTAL_CONTAINER_ID} from '~/widget/portal'
import {RelativeTime} from '~/widget/relativeTime'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CREATED = new Date('2026-08-17T07:17:29.000Z')
const MINUTE = 60 * 1000

describe('RelativeTime', () => {
    let unmount, portal, previousStore

    const render = timestamp => {
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        act(() => root.render(<RelativeTime timestamp={timestamp}/>))
        unmount = () => {
            act(() => root.unmount())
            container.remove()
        }
        return container
    }

    const advance = ms => act(() => vi.advanceTimersByTime(ms))

    beforeEach(() => {
        previousStore = currentStore()
        initStore(createStore(() => ({dimensions: {width: 1280, height: 800}})))
        portal = document.createElement('div')
        portal.id = DEFAULT_PORTAL_CONTAINER_ID
        document.body.appendChild(portal)
        vi.useFakeTimers()
        vi.setSystemTime(CREATED.getTime() + 5 * MINUTE)
    })

    afterEach(() => {
        unmount?.()
        vi.useRealTimers()
        vi.unstubAllEnvs()
        portal.remove()
        initStore(previousStore)
    })

    it('shows how long ago the timestamp was', () => {
        expect(render(CREATED.toISOString()).textContent).toBe('5 minutes ago')
    })

    it('keeps the text current as time passes', () => {
        const container = render(CREATED.toISOString())
        advance(MINUTE)
        expect(container.textContent).toBe('6 minutes ago')
        advance(2 * 60 * MINUTE)
        expect(container.textContent).toBe('2 hours ago')
    })

    it('shows the full timestamp in local time in a tooltip', () => {
        vi.stubEnv('TZ', 'Asia/Kolkata') // UTC+05:30 all year
        const container = render(CREATED.toISOString())
        act(() => container.firstChild.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
        advance(1000)
        expect(portal.textContent).toBe('2026-08-17 12:47:29')
    })
})
