import {formatDistanceStrict} from 'date-fns'
import {defer, exhaustMap, filter, finalize, groupBy, map, mergeMap, repeat, share, switchMap, take, takeUntil, takeWhile, tap, timer} from 'rxjs'

import {GOOGLE_ACCESS_TOKEN_ADDED, GOOGLE_ACCESS_TOKEN_REMOVED, GOOGLE_ACCESS_TOKEN_UPDATED, USER_DOWN, USER_UP} from '#sepal/event/definitions'
import {getLogger} from '#sepal/log'
import {autoRetry} from '#sepal/rxjs'

import {userTag} from './tag.js'
import {updateGoogleAccessToken$} from './userApi.js'

const log = getLogger('googleAccessToken')

const REFRESH_IF_EXPIRES_IN_MINUTES = 10
const MIN_RETRY_DELAY_MS = 2 * 1000 // 2 seconds
const MAX_RETRY_DELAY_MS = 10 * 60 * 1000 // 10 minutes

const getRefreshDelay = googleTokens =>
    Math.max(0, googleTokens.accessTokenExpiryDate - Date.now() - REFRESH_IF_EXPIRES_IN_MINUTES * 60000)

const isRefreshRequired = googleTokens =>
    getRefreshDelay(googleTokens) === 0

const initializeGoogleAccessTokenRefresher = ({userStore, event$}) => {

    const monitor$ = event$.pipe(
        filter(({type}) => [USER_UP, GOOGLE_ACCESS_TOKEN_ADDED, GOOGLE_ACCESS_TOKEN_UPDATED].includes(type)),
        map(({data: {user}}) => user),
        filter(({googleTokens}) => !!googleTokens),
        tap(({username, googleTokens}) => {
            const googleAccessTokenValid = googleTokens.accessTokenExpiryDate > Date.now()
            return log.debug(`${userTag(username)} connected with ${googleAccessTokenValid ? 'valid' : 'expired'} Google access token`)
        })
    )

    const unmonitor$ = event$.pipe(
        filter(({type}) => [USER_DOWN, GOOGLE_ACCESS_TOKEN_REMOVED].includes(type)),
        map(({data: {user}}) => user),
        share()
    )

    const currentUserDisconnected$ = username =>
        unmonitor$.pipe(
            filter(user => user.username === username)
        )

    const refreshDelay$ = username =>
        userStore.getUser$(username).pipe(
            map(({googleTokens}) => getRefreshDelay(googleTokens))
        )

    const refreshTrigger$ = username =>
        refreshDelay$(username).pipe(
            tap(delay => log.debug(`${userTag(username)} Google access token refresh in ${formatDistanceStrict(0, delay)}`)),
            switchMap(delay => timer(delay))
        )

    const refresh$ = username =>
        userStore.getUser$(username).pipe(
            tap(() => log.debug(`${userTag(username)} Google access token refreshing now`)),
            switchMap(user => updateGoogleAccessToken$(user).pipe(
                switchMap(({username, googleTokens}) =>
                    userStore.updateGoogleTokens$({username, googleTokens, replacing: user.googleTokens})
                )
            ))
        )

    monitor$.pipe(
        filter(({username}) => username),
        groupBy(({username}) => username),
        mergeMap(userGroup$ => userGroup$.pipe(
            tap(() => log.info(`${userTag(userGroup$.key)} Google access token monitored`)),
            exhaustMap(({username}) =>
                defer(() => refreshTrigger$(username)).pipe(
                    // warning: order of operators matters!
                    switchMap(() => refresh$(username)),
                    tap(() => log.debug(`${userTag(username)} Google access token refreshed`)),
                    take(1),
                    repeat({delay: 1000}),
                    takeWhile(({googleTokens}) => !!googleTokens),
                    takeUntil(currentUserDisconnected$(username)),
                    autoRetry({
                        maxRetries: -1,
                        minRetryDelay: MIN_RETRY_DELAY_MS,
                        maxRetryDelay: MAX_RETRY_DELAY_MS,
                        retryDelayFactor: 2,
                        onRetry: (error, retryMessage) => log.warn(`${userTag(username)} Google access token refresh error - ${retryMessage}`, error)
                    }),
                    finalize(() => log.info(`${userTag(username)} Google access token unmonitored`))
                )
            )
        ))
    ).subscribe({
        error: error => log.error('Unexpected Google access token refresh stream error', error),
        complete: () => log.error('Unexpected Google access token refresh stream closed')
    })
}

export {initializeGoogleAccessTokenRefresher, isRefreshRequired}
