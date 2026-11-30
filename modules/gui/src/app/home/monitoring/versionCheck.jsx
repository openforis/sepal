import {useEffect} from 'react'
import {distinctUntilChanged, filter, map} from 'rxjs'

import {event$} from '~/api/ws'
import {useSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {guiVersion} from '~/version'
import {Notifications} from '~/widget/notifications'

// The gateway announces the gui deployed when the tab connects and whenever it changes, once the deploy is over.
export const VersionCheck = () => {
    const [addSubscriptions] = useSubscriptions()

    useEffect(() => {
        const runningVersion = guiVersion()
        if (runningVersion) {
            addSubscriptions(
                event$.pipe(
                    filter(({type}) => type === 'guiVersion'),
                    map(({data: {version}}) => version),
                    distinctUntilChanged(),
                    filter(version => version !== runningVersion)
                ).subscribe(
                    () => notify()
                )
            )
        }
    }, [addSubscriptions])

    return null
}

const notify = () =>
    Notifications.success({
        title: msg('home.versionMismatch.title'),
        message: msg('home.versionMismatch.message'),
        timeout: 0,
        group: true
    })
