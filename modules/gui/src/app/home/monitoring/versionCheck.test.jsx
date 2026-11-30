import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

// The gateway announces the gui deployed when a tab connects and whenever it changes.

const ws = {event$: new Subject()}
vi.mock('~/api/ws', () => ({
    get event$() {
        return ws.event$
    }
}))

const notifications = []
vi.mock('~/widget/notifications', () => ({Notifications: {success: notification => notifications.push(notification)}}))
vi.mock('~/translate', () => ({msg: key => key}))

const {VersionCheck} = await import('./versionCheck')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const RUNNING = 'aaaaaaaaaaaa'
const DEPLOYED = 'bbbbbbbbbbbb'
const NEWER = 'cccccccccccc'

describe('VersionCheck', () => {
    let root

    beforeEach(() => {
        ws.event$ = new Subject()
        notifications.length = 0
        window._sepal_global_ = {version: RUNNING}
    })

    afterEach(() => {
        act(() => root.unmount())
        delete window._sepal_global_
    })

    it('tells the user to reload when another gui is deployed', () => {
        render()

        announce(DEPLOYED)

        expect(notifications.map(({title}) => title)).toEqual(['home.versionMismatch.title'])
    })

    it('stays quiet when the gui deployed is the one running', () => {
        render()

        announce(RUNNING)

        expect(notifications).toHaveLength(0)
    })

    it('tells the user once per gui deployed, however often it is announced', () => {
        render()

        announce(DEPLOYED)
        announce(DEPLOYED)
        announce(NEWER)

        expect(notifications).toHaveLength(2)
    })

    it('stays quiet in a gui running without a version', () => {
        window._sepal_global_ = {version: '__SEPAL_GUI_VERSION__'}
        render()

        announce(DEPLOYED)

        expect(notifications).toHaveLength(0)
    })

    it('ignores the message meant for GUIs from before the gateway announced the gui version', () => {
        render()

        act(() => ws.event$.next({type: 'clientVersionMismatch'}))

        expect(notifications).toHaveLength(0)
    })

    const render = () => {
        root = createRoot(document.body.appendChild(document.createElement('div')))
        act(() => root.render(<VersionCheck/>))
    }
})

const announce = version =>
    act(() => ws.event$.next({type: 'guiVersion', data: {version}}))
