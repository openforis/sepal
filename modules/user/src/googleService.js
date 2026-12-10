import {getLogger} from '#sepal/log'

import {GoogleAdcPublicationPending} from './googleAdc.js'
import {InvalidTokenError} from './googleOAuth.js'

const log = getLogger('googleService')

export class GoogleService {
    #repository
    #googleOAuth
    #saveCredentials
    #publishAdc
    #publishUserUpdated
    #clock

    constructor({repository, googleOAuth, saveCredentials, publishAdc, publishUserUpdated, clock}) {
        this.#repository = repository
        this.#googleOAuth = googleOAuth
        this.#saveCredentials = saveCredentials
        this.#publishAdc = publishAdc
        this.#publishUserUpdated = publishUserUpdated
        this.#clock = clock
    }

    // Connecting replaces the whole grant, whatever a refresh in flight started from.
    async saveTokens(username, tokens) {
        await this.#repository.updateGoogleTokens(username, tokens)
        return this.#grantChanged(username)
    }

    // Revokes the grant with Google, then clears it. Only that grant is cleared: one refreshed meanwhile still is it,
    // one connected meanwhile is not. A grant Google could not revoke is cleared all the same.
    async disconnect(username) {
        const revoked = await this.#storedTokens(username)
        if (revoked) {
            try {
                await this.#googleOAuth.revokeTokens(revoked)
            } catch (error) {
                log.info(`Failed to revoke Google tokens for '${username}': ${error.message}`)
            }
            await this.#clearGrant(username, revoked.refreshToken)
        }
        return this.#grantChanged(username)
    }

    // A refresh writes only onto the grant it started from. When the grant changed while Google was answering,
    // the answer is discarded and the grant that replaced it is used: a disconnect stays disconnected, a reconnect
    // or a competing refresh keeps its token. A token Google has rejected is cleared rather than kept: it would
    // fail on every attempt.
    async refreshGoogleTokens(username) {
        const tokens = await this.#storedTokens(username)
        if (!tokens || !dueForRefresh(tokens, this.#clock())) {
            return tokens
        }
        const refreshed = await this.#refreshOrReject(username, tokens)
        if (await this.#repository.updateGoogleTokensIfUnchanged(username, tokens, refreshed)) {
            return (await this.#grantChanged(username)).googleTokens
        }
        log.debug(`Google credentials of '${username}' changed during a refresh; using the current ones`)
        return this.#storedTokens(username)
    }

    async updateProject(username, {projectId, legacyProject}) {
        if (await this.#repository.updateGoogleProject(username, {projectId, legacyProject})) {
            await this.#grantChanged(username, {reportAdcFailure: true})
        }
    }

    async #clearGrant(username, refreshToken) {
        const tokens = await this.#storedTokens(username)
        if (tokens?.refreshToken === refreshToken
            && !await this.#repository.updateGoogleTokensIfUnchanged(username, tokens, null)) {
            await this.#clearGrant(username, refreshToken)
        }
    }

    async #refreshOrReject(username, tokens) {
        try {
            return await this.#googleOAuth.refreshAccessToken(tokens)
        } catch (error) {
            if (error instanceof InvalidTokenError) {
                log.info(`Invalid Google refresh token for '${username}'; clearing stored credentials`)
                return null
            }
            throw error
        }
    }

    // A successful token refresh rewrites both files from the saved account, including after a failed write.
    async #grantChanged(username, {reportAdcFailure = false} = {}) {
        const user = await this.#repository.findByUsername(username)
        try {
            await this.#saveCredentials(username, user.googleTokens)
        } catch (error) {
            log.warn(`Failed to write EE credentials file for '${username}': ${error.message}`)
        }
        this.#publishUserUpdated(user)
        try {
            await this.#publishAdc(user)
        } catch (error) {
            log.warn(`Failed to write sandbox Google credentials for '${username}': ${error.message}`)
            if (reportAdcFailure) {
                throw new GoogleAdcPublicationPending(error)
            }
        }
        return user
    }

    async #storedTokens(username) {
        return (await this.#repository.findByUsername(username))?.googleTokens ?? null
    }
}

// Ten minutes before expiry, that boundary included.
const REFRESH_IF_EXPIRES_IN_MS = 10 * 60 * 1000

const dueForRefresh = (tokens, now) =>
    (tokens.accessTokenExpiryDate - now.getTime()) <= REFRESH_IF_EXPIRES_IN_MS
