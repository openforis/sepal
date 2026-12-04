import {formatDistanceStrict} from 'date-fns/formatDistanceStrict'
import {catchError, map, of, switchMap, tap} from 'rxjs'

import {get$, postJson$} from '#sepal/httpClient'
import {getLogger} from '#sepal/log'

import modules from '../config/modules.json' with {type: 'json'}
import {userTag} from './tag.js'
import {SEPAL_USER_HEADER} from './user.js'

const log = getLogger('userApi')

const CURRENT_USER_URL = `http://${modules.user}/current`
const REFRESH_GOOGLE_ACCESS_TOKEN_URL = `http://${modules.user}/google/refresh-access-token`

const loadUser$ = username => {
    log.trace(`${userTag(username)} Loading user...`)
    return get$(CURRENT_USER_URL, {
        headers: {[SEPAL_USER_HEADER]: JSON.stringify({username})},
        responseType: 'json'
    }).pipe(
        map(({body}) => body),
        tap(() => log.debug(`${userTag(username)} Loaded user`))
    )
}

// The user module refreshes the grant it holds, so the caller's copy of the tokens is not sent.
const refreshGoogleAccessToken$ = ({username}) => {
    log.trace(`${userTag(username)} Refreshing Google access token...`)
    return postJson$(REFRESH_GOOGLE_ACCESS_TOKEN_URL, {
        headers: {
            [SEPAL_USER_HEADER]: JSON.stringify({username})
        },
        responseType: 'json'
    }).pipe(
        // a 204 leaves an empty body, which `json` yields as undefined
        map(({body, statusCode}) => ({googleTokens: body, statusCode})),
        tap(() => log.debug(`${userTag(username)} Refreshed Google access token`))
    )
}

const updateGoogleAccessToken$ = user => {
    log.debug(`${userTag(user.username)} Google access token refreshing...`)
    return refreshGoogleAccessToken$(user).pipe(
        switchMap(({googleTokens, statusCode}) => {
            if (statusCode !== 204) {
                if (!googleTokens) {
                    throw new Error(`${userTag(user.username)} Google access token refresh returned empty response`)
                }
                const expiration = formatDistanceStrict(googleTokens.accessTokenExpiryDate, Date.now(), {addSuffix: true})
                log.info(`${userTag(user.username)} Google access token updated, expiring ${expiration}`)
                return of({...user, googleTokens})
            } else {
                // The user module has cleared the grant Google rejected, and it alone revokes.
                log.info(`${userTag(user.username)} Google access token invalidated`)
                const {googleTokens: _revoked, ...disconnected} = user
                return of(disconnected)
            }
        }),
        catchError(error => {
            throw new Error(`${userTag(user.username)} Google access token update failed:`, {cause: error})
        })
    )
}

export {loadUser$, updateGoogleAccessToken$}
