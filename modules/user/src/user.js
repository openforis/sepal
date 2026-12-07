// Maps a sepal_user DB row to an internal user object, and that object to the public API JSON
// (userToMap). Dates are emitted as standard ISO-8601 strings: "2025-05-28T21:38:19.000Z".

const toISOString = value => {
    if (value == null) return null
    return new Date(value).toISOString()
}

const toMillis = value =>
    value == null ? null : new Date(value).getTime()

const toGoogleTokens = row => {
    if (!row.google_refresh_token && !row.google_access_token) {
        return null
    }
    return {
        accessToken: row.google_access_token,
        accessTokenExpiryDate: toMillis(row.google_access_token_expiration),
        refreshToken: row.google_refresh_token,
        projectId: row.google_project_id,
        legacyProject: !!row.google_legacy_project
    }
}

// Internal user object — includes credential/token fields the API never returns but handlers need.
const rowToUser = row => {
    if (!row) {
        return null
    }
    const admin = !!row.admin
    return {
        id: row.id,
        uid: row.uid,
        gid: row.gid,
        name: row.name,
        username: row.username,
        email: row.email,
        organization: row.organization,
        intendedUse: row.intended_use,
        googleTokens: toGoogleTokens(row),
        emailNotificationsEnabled: !!row.email_notifications_enabled,
        manualMapRenderingEnabled: !!row.manual_map_rendering_enabled,
        privacyPolicyAccepted: !!row.privacy_policy_accepted,
        status: row.status,
        roles: admin ? ['application_admin'] : [],
        systemUser: !!row.system_user,
        admin,
        creationTime: toISOString(row.creation_time),
        updateTime: toISOString(row.update_time),
        revision: row.revision,
        lastLoginTime: toMillis(row.last_login_time),
        token: row.token,
        tokenGenerationTime: toMillis(row.token_generation_time),
        passwordHash: row.password_hash,
        sshPublicKey: row.ssh_public_key
    }
}

// What leaves this module of a Google grant: the refresh token, with the client secret, is the grant itself, so it
// stays here. Callers use the access token until it expires, then ask this module for another.
const toPublicGoogleTokens = tokens =>
    tokens
        ? {
            accessToken: tokens.accessToken,
            accessTokenExpiryDate: tokens.accessTokenExpiryDate,
            projectId: tokens.projectId
        }
        : null

// The exact public API shape (matches Java UserEndpoint.userToMap).
const userToMap = (user, withGoogleTokens = true) => ({
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    organization: user.organization,
    intendedUse: user.intendedUse,
    googleUser: user.googleTokens != null,
    googleTokens: withGoogleTokens ? toPublicGoogleTokens(user.googleTokens) : null,
    emailNotificationsEnabled: user.emailNotificationsEnabled,
    manualMapRenderingEnabled: user.manualMapRenderingEnabled,
    privacyPolicyAccepted: user.privacyPolicyAccepted,
    status: user.status,
    roles: user.roles,
    systemUser: user.systemUser,
    creationTime: user.creationTime,
    updateTime: user.updateTime,
    revision: user.revision,
    admin: user.admin
})

export {rowToUser, toISOString, toPublicGoogleTokens, userToMap}
