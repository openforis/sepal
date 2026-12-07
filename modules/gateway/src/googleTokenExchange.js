import {firstValueFrom} from 'rxjs'

import {get$, postJson$} from '#sepal/httpClient'
import {getLogger} from '#sepal/log'

import modules from '../config/modules.json' with {type: 'json'}
import {apiKeyOwner, INTERNAL_ADMIN_HEADER} from './apiKeys.js'
import {usernameTag} from './tag.js'
import {SEPAL_USER_HEADER} from './user.js'

const log = getLogger('googleTokenExchange')

// The client may ask again, but the key gets it nothing as things stand: no module knows it any more, its owner is not
// active, or there is no Google account to issue a token from. The message reaches the user through their Google
// client.
export class GoogleTokenRefused extends Error {}

// Code running for a user outside the browser - in a sandbox, for one - holds a SEPAL API key, and exchanges it for
// the owner's Google access token when its Google client needs one. The key is the only authority: the owner is the
// one the module that issued it names, never the caller. The user module owns the grant and refreshes it when due; a
// key revoked or an account locked while it did gets nothing. A token already handed out stays usable until it
// expires or Google revokes it.
export class GoogleTokenExchange {
    #apiKeyOwner
    #user
    #refreshGoogleTokens
    #clock

    constructor({apiKeyOwner, user, refreshGoogleTokens, clock}) {
        this.#apiKeyOwner = apiKeyOwner
        this.#user = user
        this.#refreshGoogleTokens = refreshGoogleTokens
        this.#clock = clock
    }

    // The token handed out is the one the owner's account holds after the refresh, not the refresh's answer, which a
    // disconnect or reconnect can overtake.
    async exchange(apiKey) {
        const {username} = await this.#eligibleOwner(apiKey)
        await this.#refreshGoogleTokens(username)
        const owner = await this.#eligibleOwner(apiKey)
        if (owner.username !== username) {
            throw new GoogleTokenRefused('This SEPAL key is no longer valid; the session it belongs to may have ended.')
        }
        const tokens = owner.googleTokens
        if (!tokens) {
            throw new GoogleTokenRefused('No Google account is connected to this SEPAL account. Connect one in SEPAL, then try again.')
        }
        const expiresIn = Math.floor((tokens.accessTokenExpiryDate - this.#clock().getTime()) / 1000)
        if (expiresIn <= 0) {
            throw new Error(`The Google access token of ${usernameTag(username)} has expired`)
        }
        log.debug(() => `${usernameTag(username)} Exchanged an API key for a Google access token`)
        return {accessToken: tokens.accessToken, expiresIn}
    }

    async #eligibleOwner(apiKey) {
        const owner = await this.#apiKeyOwner(apiKey)
        if (!owner) {
            throw new GoogleTokenRefused('This SEPAL key is no longer valid; the session it belongs to may have ended.')
        }
        const user = await this.#user(owner.username)
        if (user?.status !== 'ACTIVE') {
            throw new GoogleTokenRefused('The SEPAL account is not active.')
        }
        return {username: owner.username, googleTokens: user.googleTokens}
    }
}

// The exchange's view of the modules that issue keys and of the user module, over their internal HTTP endpoints.
export const createGoogleTokenExchange = () => new GoogleTokenExchange({
    apiKeyOwner: apiKey => apiKeyOwner(apiKey, {retry: SINGLE_ATTEMPT}),
    user: async username => {
        const {statusCode, body} = await firstValueFrom(get$(USER_INFO_URL, {
            query: {username},
            headers: INTERNAL_ADMIN_HEADER,
            responseType: 'json',
            validStatuses: [OK, NOT_FOUND],
            retry: SINGLE_ATTEMPT
        }))
        return statusCode === OK ? body : null
    },
    refreshGoogleTokens: async username => {
        await firstValueFrom(postJson$(REFRESH_GOOGLE_TOKENS_URL, {
            headers: {[SEPAL_USER_HEADER]: JSON.stringify({username})},
            responseType: 'json',
            retry: SINGLE_ATTEMPT
        }))
    },
    clock: () => new Date()
})

const USER_INFO_URL = `http://${modules.user}/info`
const REFRESH_GOOGLE_TOKENS_URL = `http://${modules.user}/google/refresh-access-token`

// google-auth retries a token request that failed temporarily, so each request is tried once here.
const SINGLE_ATTEMPT = {maxRetries: 0}

const OK = 200
const NOT_FOUND = 404
