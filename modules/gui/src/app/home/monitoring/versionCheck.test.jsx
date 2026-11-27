import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The gui is served separately from the gateway, so it detects a newer deploy of itself by polling
// the build number the gui container serves, and asks the user to reload once it differs.

const POLL_INTERVAL_MS = 5 * 60 * 1000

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
        window._sepal_global_ = {buildNumber: '7'}
        server.requests.length = 0
        notifications.length = 0
        server.response = of({buildNumber: '7'})
    })

    afterEach(() => {
        act(() => root.unmount())
        vi.useRealTimers()
    })

    it('tells the user to reload once the served build differs from the running one', () => {
        server.response = of({buildNumber: '8'})
        mount()

        pass(POLL_INTERVAL_MS)
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
        expect(notifications[0].title).toBe('home.versionMismatch.title')
        expect(server.requests).toHaveLength(1)
    })

    it('stays quiet while the served build matches', () => {
        mount()

        pass(POLL_INTERVAL_MS)

        expect(server.requests).toHaveLength(1)
        expect(notifications).toHaveLength(0)
    })

    it('keeps polling after a failed request', () => {
        server.response = throwError(() => new Error('offline'))
        mount()
        pass(POLL_INTERVAL_MS)

        server.response = of({buildNumber: '8'})
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
    })

    it.each([[null], [undefined], ['<html></html>']])('ignores a response of %j and still notifies on the next mismatch', response => {
        server.response = of(response)
        mount()
        pass(POLL_INTERVAL_MS)

        server.response = of({buildNumber: '8'})
        pass(POLL_INTERVAL_MS)

        expect(notifications).toHaveLength(1)
    })

    it.each([[''], ['%VITE_BUILD_NUMBER%'], ['${BUILD_NUMBER}']])('does not poll when the running build number is %j', buildNumber => {
        window._sepal_global_ = {buildNumber}
        mount()

        pass(POLL_INTERVAL_MS)

        expect(server.requests).toHaveLength(0)
    })
})
