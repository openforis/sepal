// SandboxUserClient — createSandboxUserClient(config) → { sandboxUser(username) }.
//
// The User module supplies the SSH public key and confirms the shared ADC has been published.
//
// Auth: the worker has no user context here, so it impersonates an admin via the gateway-style
// `sepal-user` header — the user module's requireAdmin guard expects the application_admin role.
//
// Errors (non-2xx, including a user without a key, and transport) are THROWN: a sandbox started
// without the key would refuse every ssh login.

const ADMIN_ROLE = 'application_admin'
const DEFAULT_USER_URL = 'http://user'
const DEFAULT_ADMIN_USERNAME = 'sepaladmin'

const createSandboxUserClient = config => {
    const baseUrl = (config.userUrl || DEFAULT_USER_URL).replace(/\/+$/, '')
    const adminUsername = config.sepalUser || DEFAULT_ADMIN_USERNAME
    const sepalUser = JSON.stringify({username: adminUsername, roles: [ADMIN_ROLE], systemUser: true})

    const sandboxUser = async username => {
        const url = `${baseUrl}/sandbox-user?username=${encodeURIComponent(username)}&sharedGoogleAdc=true`
        const response = await fetch(url, {
            headers: {'sepal-user': sepalUser},
            signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) {
            const text = await response.text().catch(() => '')
            throw new Error(`Failed to get the sandbox user ${username}: ${response.status} ${text}`)
        }
        const user = await response.json()
        if (user.sharedGoogleAdc !== true) {
            throw new Error(`The User module did not publish sandbox Google credentials for ${username}`)
        }
        return user
    }

    return {sandboxUser}
}

export {createSandboxUserClient}
