import {delete$, get$, post$} from '~/http-client'
import {launchFailureRetry} from '~/instanceLaunchFailure'
import {uuid} from '~/uuid'

import {moduleWebSocket$} from './ws.js'

export default {
    // Admin-only: the user module pushes every user change to subscribers of the user list.
    ws: () => moduleWebSocket$('user'),

    loadCurrentUser$: () =>
        get$('/api/user/current', {
            validStatuses: [200, 401]
        }),

    loadCurrentUserReport$: ({retry}) =>
        get$('/api/sessions/report', {
            retry
        }),

    signUp$: ({username, name, email, organization, intendedUse}, recaptchaToken) =>
        post$('/api/user/signup', {
            body: {
                username,
                name,
                email,
                organization,
                intendedUse,
                recaptchaToken,
                action: 'SIGN_UP'
            }
        }),

    login$: ({username, password, recaptchaToken}) =>
        post$('/api/user/login', {
            username,
            password,
            recaptchaToken,
            validStatuses: [200, 401],
        }),

    logout$: () =>
        post$('/api/user/logout'),

    requestPasswordReset$: ({email, optional, recaptchaToken}) =>
        post$('/api/user/password/reset-request', {
            body: {email, optional, recaptchaToken}
        }),

    validateToken$: token =>
        post$('/api/user/validate/token', {
            body: {token}
        }),

    validateUsername$: ({username, recaptchaToken}) =>
        post$('/api/user/validate/username', {
            body: {username, recaptchaToken}
        }),
    
    validateEmail$: ({email, recaptchaToken}) =>
        post$('/api/user/validate/email', {
            body: {email, recaptchaToken}
        }),
    
    resetPassword$: ({token, password, recaptchaToken}) =>
        post$('/api/user/password/reset', {
            body: {token, password, recaptchaToken}
        }),

    updateCurrentUserDetails$: ({name, email, password, organization, intendedUse, emailNotificationsEnabled, manualMapRenderingEnabled, revision}) =>
        post$('/api/user/current/details', {
            body: {name, email, password, organization, intendedUse, emailNotificationsEnabled, manualMapRenderingEnabled, revision}
        }),

    acceptPrivacyPolicy$: () =>
        post$('/api/user/current/acceptPrivacyPolicy'),

    changePassword$: ({oldPassword, newPassword}) =>
        post$('/api/user/current/password', {
            body: {oldPassword, newPassword}
        }),

    sshKeys$: () =>
        get$('/api/user/current/ssh-keys'),

    // A refused key answers 400 {code}; it arrives as a value so the form can say why.
    addSshKey$: ({publicKey, name}) =>
        post$('/api/user/current/ssh-keys', {
            body: {publicKey, name},
            validStatuses: [201, 400]
        }),

    removeSshKey$: id =>
        delete$(`/api/user/current/ssh-keys/${id}`),

    getGoogleAccessRequestUrl$: destinationUrl =>
        get$('/api/user/google/access-request-url', {
            query: {destinationUrl}
        }),

    revokeGoogleAccess$: () =>
        post$('/api/user/google/revoke-access'),

    updateGoogleProject$: (projectId, legacyProject) =>
        post$('/api/user/google/project', {
            query: {projectId, legacyProject}
        }),

    // The keepAlive slider REPLACES the session's deadline — it can shorten as well as lengthen,
    // unlike every automatic signal, which may only ratchet. Handing an instance back at once is
    // still Stop; setting 0 here lets the normal warn-then-grace cycle run.
    updateCurrentUserSession$: session =>
        post$(`/api/sessions/session/${session.id}/keep-alive`, {
            body: {
                hours: session.keepAlive
            }
        }),

    // Naming the session makes the request safe to retry: a gateway timeout does not mean the
    // launch failed, and the worker answers a repeat with the session it already created.
    startCurrentUserSession$: instanceTypeId =>
        post$(`/api/sessions/instance-type/${encodeURIComponent(instanceTypeId)}`, {
            query: {sessionId: uuid()},
            retry: launchFailureRetry
        }),

    stopCurrentUserSession$: session =>
        delete$(`/api/sessions/session/${session.id}`),

    getUserList$: () =>
        get$('/api/user/list'),
    
    getBudgetReport$: () =>
        get$('/api/budget/report'),

    updateUser$: userDetails =>
        post$('/api/user/details', {
            body: userDetails
        }),

    lockUser$: username =>
        post$('/api/user/lock', {
            body: {username}
        }),

    unlockUser$: username =>
        post$('/api/user/unlock', {
            body: {username}
        }),

    getBudgetHistory$: username =>
        get$(`/api/budget/history/${encodeURIComponent(username)}`),

    updateUserBudget$: budget =>
        post$('/api/budget', {
            body: budget
        }),

    updateBudgetUpdateRequest$: budgetUpdateRequest =>
        post$('/api/budget/requestUpdate', {
            body: budgetUpdateRequest
        }),

    invalidateOtherSessions$: () =>
        post$('/api/user/invalidateOtherSessions')
}
