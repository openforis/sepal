import {useEffect} from 'react'
import {catchError, EMPTY, exhaustMap, filter, first, interval, map} from 'rxjs'

import {get$} from '~/http-client'
import {useSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

const POLL_INTERVAL_MS = 5 * 60 * 1000

// The running GUI's version, unless it runs without one, under the Vite dev server
export const guiVersion = () => {
    const version = window._sepal_global_?.version
    return isVersion(version) ? version : undefined
}

export const VersionCheck = () => {
    const [addSubscriptions] = useSubscriptions()

    useEffect(() => {
        const runningVersion = guiVersion()
        if (runningVersion) {
            addSubscriptions(
                interval(POLL_INTERVAL_MS).pipe(
                    exhaustMap(() => get$('/version.json').pipe(
                        map(response => response?.version),
                        catchError(() => EMPTY)
                    )),
                    filter(version => isVersion(version) && version !== runningVersion),
                    first()
                ).subscribe(
                    () => notify()
                )
            )
        }
    }, [addSubscriptions])

    return null
}

// The image build replaces the placeholder with a fingerprint of the built files; the Vite dev server leaves it.
const isVersion = value =>
    typeof value === 'string' && /^[0-9a-f]{12}$/.test(value)

const notify = () =>
    Notifications.success({
        title: msg('home.versionMismatch.title'),
        message: msg('home.versionMismatch.message'),
        timeout: 0,
        group: true
    })
