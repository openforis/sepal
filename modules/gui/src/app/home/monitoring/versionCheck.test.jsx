import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The gui is served separately from the gateway, so it detects a different deploy of itself by polling
// the version the gui container serves, and asks the user to reload once it differs.

const POLL_INTERVAL_MS = 5 * 60 * 1000
const RUNNING = '0123456789ab'
const OTHER = 'ba9876543210'

const server = {response: undefined, requests: []}
vi.mock('~/http-client', () => ({
    get$: url => {
        server.requests.push(url)
        return server.response
    }
}))

const notifications = []
vi.mock('~/widget/notifications', () => ({Notifications: {success: notification => notifications.push(notification)}}))
vi.mock('~/translate', () => ({msg: key => key}))

const {VersionCheck} = await import('./versionCheck')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('VersionCheck', () => {
    let root

    const mount = () => {
        root = createRoot(document.body.appendChild(document.createElement('div')))
        act(() => root.render(<VersionCheck/>))
    }

    const pass = ms => act(() => vi.advanceTimersByTime(ms))

    beforeEach(() => {
        vi.useFakeTimers()
        window._sepal_global_ = {version: RUNNING}
        server.requests.length = 0
        notifications.length = 0
        server.response = of({version: RUNNING})
    })

    afterEach(() => {
        act(() => root.unmount())
        vi.useRealTimers()
    })

    it('tells the user to reload once the served version differs from the running one', () => {
        server.response = of({version: OTHER})
        mount()

        pass(POLL_INTERVAL_MS)
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
        expect(notifications[0].title).toBe('home.versionMismatch.title')
        expect(server.requests).toHaveLength(1)
    })

    it('stays quiet while the served version matches', () => {
        mount()

        pass(POLL_INTERVAL_MS)

        expect(server.requests).toHaveLength(1)
        expect(notifications).toHaveLength(0)
    })

    it('keeps polling after a failed request', () => {
        server.response = throwError(() => new Error('offline'))
        mount()
        pass(POLL_INTERVAL_MS)

        server.response = of({version: OTHER})
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
    })

    it.each([[null], [undefined], ['<html></html>']])('ignores a response of %j and still notifies on the next mismatch', response => {
        server.response = of(response)
        mount()
        pass(POLL_INTERVAL_MS)

        server.response = of({version: OTHER})
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
    })

    it.each([[''], ['__SEPAL_GUI_VERSION__'], [undefined]])('does not poll when the running version is %j', version => {
        window._sepal_global_ = {version}
        mount()

        pass(POLL_INTERVAL_MS)

        expect(server.requests).toHaveLength(0)
    })
})
