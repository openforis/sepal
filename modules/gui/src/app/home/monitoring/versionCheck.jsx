import {useEffect} from 'react'
import {catchError, EMPTY, exhaustMap, filter, first, interval, map} from 'rxjs'

import {get$} from '~/http-client'
import {useSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

const POLL_INTERVAL_MS = 5 * 60 * 1000

export const VersionCheck = () => {
    const [addSubscriptions] = useSubscriptions()

    useEffect(() => {
        const runningBuildNumber = window._sepal_global_?.buildNumber
        if (isBuildNumber(runningBuildNumber)) {
            addSubscriptions(
                interval(POLL_INTERVAL_MS).pipe(
                    exhaustMap(() => get$('/version.json').pipe(
                        map(response => response?.buildNumber),
                        catchError(() => EMPTY)
                    )),
                    filter(buildNumber => isBuildNumber(buildNumber) && String(buildNumber) !== String(runningBuildNumber)),
                    first()
                ).subscribe(
                    () => notify()
                )
            )
        }
    }, [addSubscriptions])

    return null
}

// Under the Vite dev server the placeholders are left unreplaced.
const isBuildNumber = value =>
    !!value && !/^[%$]/.test(String(value))

const notify = () =>
    Notifications.success({
        title: msg('home.versionMismatch.title'),
        message: msg('home.versionMismatch.message'),
        timeout: 0,
        group: true
    })
