import _ from 'lodash'

import {ACCOUNT_MANAGEMENT_ROLE} from '#sepal/currentUser'
import {getLogger} from '#sepal/log'
import {storedUsername} from '#sepal/username'

import {usernameTag} from './tag.js'

const log = getLogger('user')

const SEPAL_USER_HEADER = 'sepal-user'
// Keep the legacy wire name: sandbox apps may read this API-key context.
export const API_KEY_CONTEXT_HEADER = 'sepal-session'
const SEPAL_USER_UPDATED_HEADER = 'sepal-user-updated'
const SEPAL_BUDGET_UPDATED_HEADER = 'sepal-budget-updated'

const serialize = value => {
    try {
        return value === null || value === undefined
            ? null
            : JSON.stringify(value)
    } catch (_error) {
        log.warn('Cannot serialize value:', value)
        return null
    }
}

const deserialize = value => {
    try {
        return value === null || value === undefined
            ? null
            : JSON.parse(value)
    } catch (_error) {
        log.warn('Cannot deserialize value:', value)
        return null
    }
}

const getBrowserSessionUsername = req =>
    req.session.username

const setBrowserSessionUsername = (req, username) =>
    req.session.username = storedUsername(username)

const getRequestUser = req =>
    deserialize(req.headers[SEPAL_USER_HEADER])

// Of a Google grant, only what a module or sandbox may use: the refresh token stays with the user module. An entry
// cached before the user module stopped handing it out can still carry it.
export const forwardableGoogleTokens = googleTokens =>
    googleTokens
        ? _.pick(googleTokens, ['accessToken', 'accessTokenExpiryDate', 'projectId'])
        : googleTokens

// Compare the credentials visible to Gateway so old cache entries with private fields still match their refresh.
export const applyGoogleTokenRefresh = (user, {previousGoogleTokens, googleTokens}) =>
    _.isEqual(forwardableGoogleTokens(user.googleTokens), forwardableGoogleTokens(previousGoogleTokens))
        ? {...user, googleTokens: forwardableGoogleTokens(googleTokens)}
        : user

const setRequestUser = (req, user) => {
    const userInfo = {
        ..._.pick(user, ['id', 'username', 'status', 'roles', 'systemUser', 'admin']),
        googleTokens: forwardableGoogleTokens(user.googleTokens),
        username: storedUsername(user.username)
    }
    // Account management is granted by this request's credentials, never by the cached account.
    userInfo.roles = (userInfo.roles || []).filter(role => role !== ACCOUNT_MANAGEMENT_ROLE)
    if (req.authenticatedWithApiKey) {
        userInfo.roles = userInfo.roles.filter(role => role !== 'application_admin')
        userInfo.admin = false
        userInfo.systemUser = false
    } else {
        userInfo.roles.push(ACCOUNT_MANAGEMENT_ROLE)
    }
    log.isTrace()
        ? log.trace(`${usernameTag(user.username)} Injecting user into request headers:`, userInfo)
        : log.isDebug() && log.debug(`${usernameTag(user.username)} Injecting user into request headers`)
    req.headers[SEPAL_USER_HEADER] = serialize(userInfo)
}

const removeRequestUser = req =>
    delete req.headers[SEPAL_USER_HEADER]

export const getApiKeyContext = req =>
    deserialize(req.headers[API_KEY_CONTEXT_HEADER])

export const setApiKeyContext = (req, {sessionId, workerType, taskId}) => {
    log.debug(() => `Injecting API-key context into request headers: ${workerType} ${sessionId ?? taskId}`)
    req.headers[API_KEY_CONTEXT_HEADER] = serialize({sessionId, workerType, taskId})
}

export const removeApiKeyContext = req =>
    delete req.headers[API_KEY_CONTEXT_HEADER]

export {
    deserialize,
    getBrowserSessionUsername,
    getRequestUser,
    removeRequestUser,
    SEPAL_BUDGET_UPDATED_HEADER,
    SEPAL_USER_HEADER,
    SEPAL_USER_UPDATED_HEADER,
    serialize,
    setBrowserSessionUsername,
    setRequestUser}
