import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {event$} from '~/api/ws'
import {VersionCheck} from '~/app/home/monitoring/versionCheck'
import {published$} from '~/widget/notificationPublisher'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

const RUNNING = 'aaaaaaaaaaaa'
const DEPLOYED = 'bbbbbbbbbbbb'
const NEWER = 'cccccccccccc'

describe('VersionCheck', () => {
    let root, container, notificationWatch, notifications

    beforeEach(() => {
        notifications = []
        notificationWatch = published$.subscribe(notification => notifications.push(notification))
        vi.stubGlobal('_sepal_global_', {version: RUNNING})
    })

    afterEach(() => {
        act(() => root?.unmount())
        root = null
        container?.remove()
        notificationWatch.unsubscribe()
        vi.unstubAllGlobals()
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

        act(() => event$.next({type: 'clientVersionMismatch'}))

        expect(notifications).toHaveLength(0)
    })

    const render = () => {
        container = document.body.appendChild(document.createElement('div'))
        root = createRoot(container)
        act(() => root.render(<VersionCheck/>))
    }
})

const announce = version =>
    act(() => event$.next({type: 'guiVersion', data: {version}}))
