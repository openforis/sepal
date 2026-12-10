import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {after, before, describe, mock, test} from 'node:test'

import express from 'express'
import {filter, firstValueFrom, Subject, timeout} from 'rxjs'

import {USER_UPDATED} from '#sepal/event/definitions'

import {MemoryRedis} from './testSupport/memoryRedis.js'

// The user module's internal endpoints, which skip authentication and rate limiting or serve only other modules: over real HTTP,
// through the real user middleware, authentication middleware and proxy, to a stand-in for the user
// module that serves them, matching paths case-insensitively as its router does.

const ALICE = {id: 1, username: 'alice', roles: [], status: 'ACTIVE', revision: 1}
const PASSWORD = 'password'
let account = ALICE

const listen = app => new Promise(resolve => {
    const server = createServer(app)
    server.listen(0, '127.0.0.1', () => resolve(server))
})

const upstream = await startUpstream()

mock.module('../config/modules.json', {
    exports: {
        default: {user: upstream.address, worker: upstream.address}
    }
})

// The real configuration parses process arguments at import and exits the process when a mandatory
// one is missing, which under a test runner they all are.
mock.module('./config.js', {
    exports: {
        sepalHost: 'sepal.test'
    }
})

const {AuthMiddleware} = await import('./authMiddleware.js')
const {GoogleAccessTokenMiddleware} = await import('./googleAccessTokenMiddleware.js')
const {Proxy} = await import('./proxy.js')
const {UserStore} = await import('./userStore.js')

describe('internal module endpoints', () => {
    test('are not found through the gateway, even by an authenticated user', async () => {
        assert.equal((await request('POST', '/api/user/auth/password')).status, 404)
        assert.equal((await request('GET', '/api/user/auth/authorized-keys')).status, 404)
        assert.equal((await request('GET', '/api/user/nss/snapshot')).status, 404)
        assert.equal((await request('POST', '/api/user/google/refresh-access-token')).status, 404)
        assert.equal((await request('GET', '/api/user/sandbox-user?username=alice')).status, 404)
        assert.equal((await request('POST', '/api/sessions/api-key-authenticate')).status, 404)
    })

    test('are not found however the path is cased', async () => {
        assert.equal((await request('POST', '/api/user/AUTH/password')).status, 404)
        assert.equal((await request('GET', '/api/user/Nss/snapshot')).status, 404)
    })
})

describe('the user module\'s other endpoints', () => {
    test('stay reachable through the gateway', async () => {
        const {status, body} = await request('GET', '/api/user/echo')

        assert.equal(status, 200)
        assert.equal(body, 'echo')
    })

    test('reloads a saved project after User reports delayed sandbox publication', async () => {
        await firstValueFrom(gateway.userStore.setUser$(ALICE))
        const updated = firstValueFrom(gateway.events.pipe(
            filter(({type, data}) => type === USER_UPDATED && data.user.revision === 2),
            timeout(2000)
        ))

        const [response] = await Promise.all([request('POST', '/api/user/google/project'), updated])

        assert.equal(response.status, 503)
        const cached = await firstValueFrom(gateway.userStore.getUser$(ALICE.username))
        assert.equal(cached.googleTokens.projectId, 'saved-project')
    })
})

let gatewayUrl

const startGateway = async () => {
    const events = new Subject()
    const userStore = UserStore(new MemoryRedis(), events)
    const {authMiddleware} = AuthMiddleware(userStore, async () => {})
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(userStore)
    const app = express()
    // No browser login: these requests arrive with credentials, not a cookie.
    app.use((req, _res, next) => {
        req.session = {}
        next()
    })
    app.use(userStore.userMiddleware)
    Proxy(userStore, authMiddleware, googleAccessTokenMiddleware).proxyEndpoints(app)
    const server = await listen(app)
    gatewayUrl = `http://127.0.0.1:${server.address().port}`
    return {userStore, events, close: () => new Promise(resolve => server.close(resolve))}
}

const request = async (method, path) => {
    const response = await fetch(`${gatewayUrl}${path}`, {
        method,
        headers: {
            'Authorization': `Basic ${Buffer.from(`${ALICE.username}:${PASSWORD}`).toString('base64')}`,
            'No-auth-challenge': 'true'
        }
    })
    return {status: response.status, body: await response.text()}
}

async function startUpstream() {
    const app = express()
    app.use(express.urlencoded({extended: false}))
    app.post('/authenticate', (req, res) => {
        const {username, password} = req.body
        username === ALICE.username && password === PASSWORD
            ? res.json(ALICE)
            : res.status(401).json({})
    })
    app.post('/auth/password', (_req, res) => res.json(ALICE))
    app.get('/auth/authorized-keys', (_req, res) => res.send('ssh-ed25519 AAAA alice'))
    app.get('/nss/snapshot', (_req, res) => res.json([ALICE]))
    app.post('/google/refresh-access-token', (_req, res) => res.json({accessToken: 'access'}))
    app.get('/sandbox-user', (_req, res) => res.json({publicKey: 'ssh-ed25519 AAAA sepal'}))
    app.post('/sessions/api-key-authenticate', (_req, res) => res.json({username: ALICE.username, sessionId: 'session-1'}))
    app.get('/current', (_req, res) => res.json(account))
    app.post('/google/project', (_req, res) => {
        account = {...ALICE, revision: 2, googleTokens: {projectId: 'saved-project'}}
        res.set('sepal-user-updated', ALICE.username).status(503).json({defaultMessage: 'Sandbox update delayed.'})
    })
    app.get('/echo', (_req, res) => res.send('echo'))
    const server = await listen(app)
    return {
        address: `127.0.0.1:${server.address().port}`,
        close: () => new Promise(resolve => server.close(resolve))
    }
}

// node:test may run a root-level before hook while this file is still being evaluated, so the hooks
// are registered after the helpers they call.
let gateway

before(async () => {
    gateway = await startGateway()
})

after(async () => {
    await Promise.all([gateway.close(), upstream.close()])
})
