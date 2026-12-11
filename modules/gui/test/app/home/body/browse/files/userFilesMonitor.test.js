import {finalize, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {UserFilesMonitor} from '~/app/home/body/browse/files/userFilesMonitor'

describe('UserFilesMonitor', () => {
    let ws
    const subscriptions = []

    beforeEach(() => {
        ws = fakeUserFilesWs()
    })

    afterEach(() => subscriptions.splice(0).forEach(subscription => subscription.unsubscribe()))

    it('opens the connection only when subscribed, including folders requested beforehand', () => {
        const openWebSocket = vi.fn(() => ws)
        const monitor = new UserFilesMonitor(openWebSocket)
        monitor.watch(['downloads'])
        expect(openWebSocket).not.toHaveBeenCalled()

        subscriptions.push(monitor.subscribe(() => {}))
        ws.ready(true)

        expect(openWebSocket).toHaveBeenCalledTimes(1)
        expect(ws.sent).toEqual([{monitor: ['downloads'], reset: true}])
    })

    it('releases the connection and stops reporting updates when unsubscribed', () => {
        const monitor = new UserFilesMonitor(() => ws)
        const onUpdate = vi.fn()
        const subscription = monitor.subscribe(onUpdate)
        subscriptions.push(subscription)
        monitor.watch(['downloads'])

        subscription.unsubscribe()
        ws.update({path: 'downloads', items: {}})

        expect(ws.closed).toBe(true)
        expect(onUpdate).not.toHaveBeenCalled()
    })

    describe('watch', () => {
        it('starts watching the requested folders once the module is ready', () => {
            const monitor = subscribed()

            monitor.watch(['', 'downloads'])
            ws.ready(true)

            expect(ws.sent).toEqual([{monitor: ['', 'downloads'], reset: true}])
        })

        it('starts and stops watching only the folders that changed', () => {
            const monitor = subscribed()
            ws.ready(true)
            monitor.watch(['', 'downloads'])

            monitor.watch(['', 'scripts'])

            expect(ws.sent.slice(-2)).toEqual([
                {unmonitor: ['downloads']},
                {monitor: ['scripts']}
            ])
        })

        it('sends nothing when the folders are unchanged', () => {
            const monitor = subscribed()
            ws.ready(true)
            monitor.watch(['', 'downloads'])
            const sent = ws.sent.length

            monitor.watch(['', 'downloads'])

            expect(ws.sent.length).toEqual(sent)
        })

        it('keeps watching a subfolder when its parent is no longer watched', () => {
            const monitor = subscribed()
            ws.ready(true)
            monitor.watch(['', 'a', 'a/b'])

            monitor.watch(['', 'a/b'])

            expect(ws.sent.slice(-2)).toEqual([
                {unmonitor: ['a']},
                {monitor: ['a/b']}
            ])
        })

        it('watches all requested folders again when the module becomes ready again', () => {
            const monitor = subscribed()
            ws.ready(true)
            monitor.watch(['', 'downloads'])

            ws.ready(false)
            monitor.watch(['', 'downloads', 'downloads/mosaic'])
            ws.ready(true)

            expect(ws.sent.at(-1)).toEqual({monitor: ['', 'downloads', 'downloads/mosaic'], reset: true})
        })
    })

    describe('updates', () => {
        it('reports the items of watched folders', () => {
            const onUpdate = vi.fn()
            const monitor = subscribed(onUpdate)
            ws.ready(true)
            monitor.watch([''])

            ws.update({path: '', items: {downloads: {dir: true}}})

            expect(onUpdate).toHaveBeenCalledWith({path: '', items: {downloads: {dir: true}}})
        })

        it('ignores folders that are no longer watched', () => {
            const onUpdate = vi.fn()
            const monitor = subscribed(onUpdate)
            ws.ready(true)
            monitor.watch(['', 'downloads'])
            monitor.watch([''])

            ws.update({path: 'downloads', items: {}})

            expect(onUpdate).not.toHaveBeenCalled()
        })
    })

    it('asks the module to remove paths', () => {
        const monitor = subscribed()
        ws.ready(true)

        monitor.remove(['downloads/old'])

        expect(ws.sent.at(-1)).toEqual({remove: ['downloads/old']})
    })

    const subscribed = (onUpdate = () => {}) => {
        const monitor = new UserFilesMonitor(() => ws)
        subscriptions.push(monitor.subscribe(onUpdate))
        return monitor
    }
})

const fakeUserFilesWs = () => {
    const upstream$ = new Subject()
    const downstream$ = new Subject()
    const sent = []
    let closed = false
    upstream$.subscribe(message => sent.push(message))
    return {
        upstream$,
        downstream$: downstream$.pipe(finalize(() => closed = true)),
        sent,
        get closed() {
            return closed
        },
        ready: ready => downstream$.next({ready}),
        update: data => downstream$.next({data})
    }
}
