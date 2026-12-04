import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {after, before, describe, mock, test} from 'node:test'

import express from 'express'
import {Subject} from 'rxjs'

import {MemoryRedis} from './testSupport/memoryRedis.js'

// What a module or sandbox learns of the logged-in user: over real HTTP, through the real user store, user and
// authentication middleware, module proxy and sandbox proxy, to a stand-in that reports the header it received. The
// user's cache entry was written before Google refresh tokens were kept out of it, as an entry in a running
// deployment's Redis may have been.

const GOOGLE_TOKENS = {accessToken: 'access', accessTokenExpiryDate: Date.now() + 60 * 60 * 1000, projectId: 'a-project'}
const CAROL = {
    id: 4, username: 'carol', roles: [], status: 'ACTIVE', revision: 1,
    googleTokens: {...GOOGLE_TOKENS, refreshToken: 'refresh', legacyProject: false}
}

const listen = app => new Promise(resolve => {
    const server = createServer(app)
    server.listen(0, '127.0.0.1', () => resolve(server))
})

const upstream = await startUpstream()

mock.module('../config/modules.json', {
    exports: {default: {gee: upstream.address}}
})

// The real configuration parses process arguments at import and exits the process when a mandatory
// one is missing, which under a test runner they all are.
mock.module('./config.js', {
    exports: {sepalHost: 'sepal.test'}
})

const {AuthMiddleware} = await import('./authMiddleware.js')
const {GoogleAccessTokenMiddleware} = await import('./googleAccessTokenMiddleware.js')
const {Proxy} = await import('./proxy.js')
const {createSandboxProxy} = await import('./sandbox/sandboxProxy.js')
const {UserStore} = await import('./userStore.js')

describe('the user forwarded with a request', () => {
    test('carries the access token and project to a module, but not the refresh token', async () => {
        const forwarded = await forwardedUser('/api/gee/echo')

        assert.deepEqual(forwarded.googleTokens, GOOGLE_TOKENS)
    })

    test('carries the access token and project into a sandbox, but not the refresh token', async () => {
        const forwarded = await forwardedUser('/api/sandbox/jupyter/echo')

        assert.deepEqual(forwarded.googleTokens, GOOGLE_TOKENS)
    })
})

let gatewayUrl

const startGateway = async () => {
    const redis = new MemoryRedis()
    redis.values.set(`user:${CAROL.username}`, JSON.stringify(CAROL))
    const userStore = UserStore(redis, new Subject())
    const {authMiddleware} = AuthMiddleware(userStore, async () => {})
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(userStore)
    const sandboxProxy = createSandboxProxy({
        resolveTarget: async () => ({host: '127.0.0.1', port: upstream.port, sessionId: 'worker-session'}),
        ensureServerStarted: async () => {},
        forgetServerStarted: () => {},
        sepalHost: 'sepal.test'
    })
    const app = express()
    // Stands in for the cookie session of a logged-in browser.
    app.use((req, _res, next) => {
        req.session = {username: CAROL.username}
        next()
    })
    app.use(userStore.userMiddleware)
    app.use('/api/sandbox', authMiddleware, googleAccessTokenMiddleware, sandboxProxy.middleware)
    Proxy(userStore, authMiddleware, googleAccessTokenMiddleware).proxyEndpoints(app)
    const server = await listen(app)
    gatewayUrl = `http://127.0.0.1:${server.address().port}`
    return {close: () => new Promise(resolve => server.close(resolve))}
}

const forwardedUser = async path => {
    const response = await fetch(`${gatewayUrl}${path}`, {headers: {'No-auth-challenge': 'true'}})
    assert.equal(response.status, 200)
    return JSON.parse((await response.json())['sepal-user'])
}

async function startUpstream() {
    const app = express()
    app.use((req, res) => res.json({'sepal-user': req.headers['sepal-user']}))
    const server = await listen(app)
    return {
        address: `127.0.0.1:${server.address().port}`,
        port: server.address().port,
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
