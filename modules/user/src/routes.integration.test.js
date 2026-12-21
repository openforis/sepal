import assert from 'node:assert/strict'
import {after, before, beforeEach, describe, mock, test} from 'node:test'

import {ACCOUNT_MANAGEMENT_ROLE} from '#sepal/currentUser'
import {configureNoLogging} from '#sepal/log'

// routes -> userApi -> email/googleOAuth/recaptcha -> config.js (commander). Mock config before the chain.
mock.module('./config.js', {
    exports: {
        amqpUri: 'amqp://localhost',
        googleOauthCallbackBaseUrl: '',
        googleOauthClientId: '',
        googleOauthClientSecret: '',
        googleProjectId: '',
        port: 80,
        recaptchaApiKey: '',
        recaptchaMinScore: 0.7,
        recaptchaOptional: true,
        recaptchaSiteKey: '',
        sepalHost: 'sepal.example.org'
    }
})

const server = await import('#sepal/httpServer')
const {hashPassword} = await import('./crypto.js')
const {GoogleService} = await import('./googleService.js')
const {LoginThrottle} = await import('./loginThrottle.js')
const {createRoutes} = await import('./routes.js')
const {UserApi} = await import('./userApi.js')
const {SshKeyApi} = await import('./sshKeyApi.js')

// Requests through the real server: the routes as the module registers them, the guards that protect
// them, and the api they reach.

describe('the user routes', () => {
    let running
    let url
    let users
    let keys
    let passwordHash

    before(async () => {
        configureNoLogging()
        passwordHash = await hashPassword(PASSWORD)
        running = await startServer()
        url = path => `http://127.0.0.1:${running.address().port}${path}`
    })

    beforeEach(() => {
        users = {bob: aUser(), alice: aUser({id: 2, username: 'alice', email: 'alice@example.org'})}
        keys = []
    })

    after(() => running && new Promise(resolve => running.close(resolve)))

    test('answer a healthcheck', async () => {
        const response = await request('GET', '/healthcheck')

        assert.equal(response.status, 200)
        assert.deepEqual(response.body, {status: 'ok'})
    })

    describe('without authentication', () => {
        test('authenticate a user against their password', async () => {
            const response = await request('POST', '/authenticate', {body: {username: 'bob', password: PASSWORD}})

            assert.equal(response.status, 200)
            assert.equal(response.body.username, 'bob')
        })

        test('refuse a wrong password', async () => {
            const response = await request('POST', '/authenticate', {body: {username: 'bob', password: 'wrong'}})

            assert.equal(response.status, 401)
        })

        test('refuse even a correct password once it failed too often from that client address', async () => {
            const clientIp = '192.0.2.1'
            await failLoginsFrom('/authenticate', clientIp)

            const response = await request('POST', '/authenticate', {body: {username: 'bob', password: PASSWORD, clientIp}})

            assert.equal(response.status, 429)
        })

        test('refuse even a correct ssh password once it failed too often from that client address', async () => {
            const clientIp = '192.0.2.2'
            await failLoginsFrom('/auth/password', clientIp)

            const response = await request('POST', '/auth/password', {body: {username: 'bob', password: PASSWORD, clientIp}})

            assert.equal(response.status, 429)
        })
    })

    describe('for the current user', () => {
        test('report who they are', async () => {
            const response = await request('GET', '/current', {user: someone('bob')})

            assert.equal(response.status, 200)
            assert.equal(response.body.username, 'bob')
        })

        // /login is an alias for the same handler; the GUI posts to it after the gateway signs the user in.
        test('report who they are on login as well', async () => {
            const response = await request('POST', '/login', {user: someone('bob')})

            assert.equal(response.status, 200)
            assert.equal(response.body.username, 'bob')
        })

        test('refuse a request carrying no user', async () => {
            const response = await request('GET', '/current')

            assert.equal(response.status, 401)
        })
    })

    describe('for an administrator', () => {
        test('list the users', async () => {
            const response = await request('GET', '/list', {user: someone('bob', ADMIN_ROLES)})

            assert.equal(response.status, 200)
            assert.deepEqual(response.body.map(({username}) => username).sort(), ['alice', 'bob'])
        })

        test('report one user by name', async () => {
            const response = await request('GET', '/info?username=alice', {user: someone('bob', ADMIN_ROLES)})

            assert.equal(response.status, 200)
            assert.equal(response.body.username, 'alice')
        })

        test('refuse a user without the admin role', async () => {
            const response = await request('GET', '/list', {user: someone('bob')})

            assert.equal(response.status, 403)
        })
    })

    describe('sensitive account operations', () => {
        const operations = [
            ['POST', '/current/password'],
            ['POST', '/current/details'],
            ['POST', '/current/acceptPrivacyPolicy'],
            ['GET', '/current/ssh-keys'],
            ['POST', '/current/ssh-keys'],
            ['DELETE', '/current/ssh-keys/1'],
            ['GET', '/google/access-request-url'],
            ['GET', '/google/associate-account'],
            ['POST', '/google/revoke-access'],
            ['POST', '/google/project']
        ]

        for (const [method, path] of operations) {
            test(`${method} ${path} requires account-management permission`, async () => {
                for (const roles of [[], ADMIN_ROLES]) {
                    const response = await request(method, path, {user: someone('bob', roles)})

                    assert.equal(response.status, 403)
                }
            })
        }

        test('internal Google token refresh remains available without account-management permission', async () => {
            const response = await request('POST', '/google/refresh-access-token', {user: someone('bob', [])})

            assert.equal(response.status, 204)
        })

        test('redirects the browser after linking when the ADC write fails', async () => {
            const response = await request('GET', '/google/associate-account?code=fixture&state=valid', {user: someone('bob')})

            assert.equal(response.status, 302)
            assert.equal(response.headers.get('location'), '/linked')
            assert.equal(response.headers.get('sepal-user-updated'), 'bob')
            assert.deepEqual(users.bob.googleTokens, GOOGLE_TOKENS)
        })

        test('disconnects successfully when the ADC write fails', async () => {
            users.bob.googleTokens = GOOGLE_TOKENS

            const response = await request('POST', '/google/revoke-access', {user: someone('bob')})

            assert.equal(response.status, 200)
            assert.equal(response.headers.get('sepal-user-updated'), 'bob')
            assert.equal(response.body.googleTokens, null)
            assert.equal(users.bob.googleTokens, null)
        })

        test('reports delayed sandbox publication and tells Gateway to reload the saved project', async () => {
            users.bob.googleTokens = GOOGLE_TOKENS

            const response = await request('POST', '/google/project?projectId=new-project', {user: someone('bob')})

            assert.equal(response.status, 503)
            assert.equal(response.body.defaultMessage, 'Sandbox update delayed.')
            assert.equal(response.headers.get('sepal-user-updated'), 'bob')
            assert.equal(users.bob.googleTokens.projectId, 'new-project')
        })
    })

    describe('for the current user\'s ssh keys', () => {
        test('refuse a request carrying no user', async () => {
            const response = await request('GET', '/current/ssh-keys')

            assert.equal(response.status, 401)
        })

        test('add, list and remove a key', async () => {
            const added = await request('POST', '/current/ssh-keys', {user: someone('bob'), body: {publicKey: ED25519_LINE}})
            const listed = await request('GET', '/current/ssh-keys', {user: someone('bob')})
            const removed = await request('DELETE', `/current/ssh-keys/${added.body.id}`, {user: someone('bob')})
            const remaining = await request('GET', '/current/ssh-keys', {user: someone('bob')})

            assert.equal(added.status, 201)
            assert.deepEqual(listed.body, [added.body])
            assert.equal(removed.status, 204)
            assert.deepEqual(remaining.body, [])
        })

        test('serve a user\'s authorized keys as plain text, without authentication', async () => {
            await request('POST', '/current/ssh-keys', {user: someone('bob'), body: {publicKey: ED25519_LINE}})

            const response = await request('GET', '/auth/authorized-keys?username=bob')

            assert.equal(response.status, 200)
            assert.equal(response.body, `${ED25519_LINE}\n`)
        })
    })

    const request = async (method, path, {user, body} = {}) => {
        const response = await fetch(url(path), {
            method,
            redirect: 'manual',
            headers: {
                'content-type': 'application/json',
                ...(user ? {'sepal-user': JSON.stringify(user)} : {})
            },
            body: body === undefined ? undefined : JSON.stringify(body)
        })
        const text = await response.text()
        const json = response.headers.get('content-type')?.includes('application/json')
        return {status: response.status, headers: response.headers, body: text && json ? JSON.parse(text) : text || null}
    }

    const failLoginsFrom = async (path, clientIp) => {
        for (let attempt = 1; attempt <= MAX_USERNAME_FAILURES; attempt++) {
            await request('POST', path, {body: {username: 'bob', password: 'wrong', clientIp}})
        }
    }

    // The api over a repository that answers from memory, so a response says which handler ran.
    const startServer = () => {
        const repository = {
            findByUsername: async username => users[(username || '').toLowerCase()] ?? null,
            listUsers: async () => Object.values(users),
            setLastLoginTime: async () => undefined,
            updatePassword: async () => undefined,
            updateGoogleTokens: async (username, googleTokens) => {
                users[username] = {...users[username], googleTokens}
            },
            updateGoogleTokensIfUnchanged: async (username, expected, googleTokens) => {
                assert.equal(expected, users[username].googleTokens)
                await repository.updateGoogleTokens(username, googleTokens)
                return true
            },
            updateGoogleProject: async (username, project) => {
                await repository.updateGoogleTokens(username, {...users[username].googleTokens, ...project})
                return true
            }
        }
        const googleOAuth = {
            destinationPath: (_username, state) => state === 'valid' ? '/linked' : null,
            requestTokens: async () => GOOGLE_TOKENS,
            revokeTokens: async () => {}
        }
        const api = new UserApi({
            repository,
            googleService: new GoogleService({
                repository, googleOAuth,
                saveCredentials: async () => {},
                publishAdc: async () => { throw new Error('home unavailable') },
                publishUserUpdated: () => {},
                clock: () => new Date()
            }),
            googleOAuth,
            ensureProvisioned: async user => user,
            loginThrottle: new LoginThrottle({maxUsernameFailures: MAX_USERNAME_FAILURES})
        })
        const sshKeyRepository = {
            list: async username => keys.filter(key => key.username === username),
            count: async username => keys.filter(key => key.username === username).length,
            add: async (username, key) => {
                const stored = {...key, id: keys.length + 1, username, creationTime: '2026-09-28T10:00:00.000Z'}
                keys.push(stored)
                return stored
            },
            remove: async (username, id) => {
                const index = keys.findIndex(key => key.username === username && key.id === id)
                return index >= 0 && keys.splice(index, 1).length === 1
            }
        }
        const sshKeyApi = new SshKeyApi({userRepository: repository, sshKeyRepository, notifyKeyAdded: () => undefined})
        return server.start({
            port: 0,
            routes: createRoutes({userApi: api, sshKeyApi}),
            // The default collects process-wide Prometheus metrics, which this has nothing to say about.
            metricsMiddleware: (_ctx, next) => next()
        })
    }

    const someone = (username, roles = [ACCOUNT_MANAGEMENT_ROLE]) => ({username, roles})

    const aUser = (over = {}) => ({
        id: 1, uid: 1, gid: 1, name: 'Bob', username: 'bob', email: 'bob@example.org',
        organization: null, intendedUse: null, googleTokens: null,
        emailNotificationsEnabled: true, manualMapRenderingEnabled: false, privacyPolicyAccepted: false,
        status: 'ACTIVE', roles: [], systemUser: false, admin: false,
        creationTime: '2026-01-01T00:00:00.000Z', updateTime: '2026-01-01T00:00:00.000Z',
        lastLoginTime: null, token: null, tokenGenerationTime: null,
        passwordHash, sshPublicKey: null, ...over
    })

    const PASSWORD = 'a-long-enough-password'
    const GOOGLE_TOKENS = {refreshToken: 'refresh', accessToken: 'access', projectId: 'old-project'}
    const MAX_USERNAME_FAILURES = 10
    const ED25519_LINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFTTtG0hPe95rIxeTXi4nSx4CHf59bz6WQ6e8K0fhOWn'
    const ADMIN_ROLES = ['application_admin']
})
