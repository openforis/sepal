import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {after, before, beforeEach, describe, mock, test} from 'node:test'

import express from 'express'

import {
    ACCESS_TOKEN_TYPE, GOOGLE_TOKEN_PATH, SANDBOX_SESSION_TOKEN_TYPE, SANDBOX_TOKEN_AUDIENCE, TOKEN_EXCHANGE_GRANT
} from '#sepal/googleTokenExchange'
import {configureNoLogging} from '#sepal/log'

// The token exchange uses the real HTTP route and module clients, with stand-ins for the key issuers and User.

const SESSION_KEY = 'session-key'
const OTHER_SESSION_KEY = 'second-session-key'
const TASK_KEY = 'task_key'
const ALICE = {username: 'alice', status: 'ACTIVE'}
const LIFETIME_SECONDS = 3000

const listen = app => new Promise(resolve => {
    const server = createServer(app)
    server.listen(0, '127.0.0.1', () => resolve(server))
})

const upstream = await startUpstream()

mock.module('../config/modules.json', {
    exports: {default: {worker: upstream.address, taskManager: upstream.address, user: upstream.address}}
})

const {createGoogleTokenExchange} = await import('./googleTokenExchange.js')
const {googleTokenRoute} = await import('./googleTokenRoute.js')

describe('the Google token exchange', () => {
    beforeEach(() => {
        upstream.googleTokens = googleTokens()
        upstream.refreshFails = false
        upstream.duringRefresh = undefined
        upstream.activeKeys = new Set([SESSION_KEY, OTHER_SESSION_KEY])
        upstream.refreshedFor = []
        upstream.workerLookups = []
    })

    test('answers with the session owner\'s access token, never to be cached', async () => {
        const response = await requestToken(tokenExchange())

        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        assert.equal(response.body.access_token, 'access')
        assert.equal(response.body.token_type, 'Bearer')
        assert.ok(response.body.expires_in > LIFETIME_SECONDS - 60 && response.body.expires_in <= LIFETIME_SECONDS)
        assert.equal(response.body.issued_token_type, ACCESS_TOKEN_TYPE)
        assert.deepEqual(upstream.refreshedFor, [ALICE.username])
        assert.deepEqual(upstream.workerLookups, [SESSION_KEY, SESSION_KEY])
    })

    test('refuses a task key for the sandbox grant', async () => {
        const response = await requestToken(tokenExchange({subject_token: TASK_KEY}))

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_grant')
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('refuses a key no module knows, without refreshing anything', async () => {
        const response = await requestToken(tokenExchange({subject_token: 'another-key'}))

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_grant')
        assert.match(response.body.error_description, /no longer valid/)
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('refuses with an explanation when no Google account is connected', async () => {
        upstream.googleTokens = null

        const response = await requestToken(tokenExchange())

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_grant')
        assert.match(response.body.error_description, /Google account/)
    })

    test('reports a failing user module as temporary', async () => {
        upstream.refreshFails = true

        const response = await requestToken(tokenExchange())

        assert.equal(response.status, 503)
        assert.equal(response.body.error, 'temporarily_unavailable')
    })

    // The route reads no session and no forwarded identity: the key is its only authority.
    test('refuses a request without a key, whoever it claims to come from', async () => {
        const response = await requestToken(tokenExchange({subject_token: ''}), {'sepal-user': JSON.stringify(ALICE)})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_request')
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('rejects the retired refresh-token grant before looking up the key', async () => {
        const response = await requestToken({grant_type: 'refresh_token', refresh_token: SESSION_KEY})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'unsupported_grant_type')
        assert.deepEqual(upstream.workerLookups, [])
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('exchanges the sandbox key for its owner even with a different claimed username', async () => {
        const response = await requestToken(tokenExchange({username: 'bob'}), {'sepal-user': '{"username":"bob"}'})
        assert.equal(response.status, 200)
        assert.equal(response.body.access_token, 'access')
        assert.equal(response.body.issued_token_type, ACCESS_TOKEN_TYPE)
        assert.ok(response.body.expires_in > LIFETIME_SECONDS - 60 && response.body.expires_in <= LIFETIME_SECONDS)
        assert.deepEqual(upstream.refreshedFor, [ALICE.username])
    })

    for (const [field, value] of Object.entries({
        audience: 'another-audience', subject_token_type: 'bad-type', requested_token_type: 'bad-type',
    })) {
        test(`rejects an unexpected ${field} before refreshing`, async () => {
            const response = await requestToken(tokenExchange({[field]: value}))
            assert.equal(response.status, 400)
            assert.equal(response.body.error, 'invalid_request')
            assert.deepEqual(upstream.refreshedFor, [])
        })
    }

    test('rechecks the exchanged key after refresh, leaving another session usable', async () => {
        upstream.duringRefresh = () => upstream.activeKeys.delete(SESSION_KEY)
        const closed = await requestToken(tokenExchange())
        assert.equal(closed.body.error, 'invalid_grant')

        const open = await requestToken(tokenExchange({subject_token: OTHER_SESSION_KEY}))
        assert.equal(open.body.access_token, 'access')

        upstream.googleTokens = null
        assert.equal((await requestToken(tokenExchange({subject_token: OTHER_SESSION_KEY}))).body.error, 'invalid_grant')
        assert.equal((await requestToken(tokenExchange())).body.error, 'invalid_grant')
    })
})

const tokenExchange = (overrides = {}) => ({
    grant_type: TOKEN_EXCHANGE_GRANT,
    subject_token: SESSION_KEY,
    subject_token_type: SANDBOX_SESSION_TOKEN_TYPE,
    requested_token_type: ACCESS_TOKEN_TYPE,
    audience: SANDBOX_TOKEN_AUDIENCE,
    ...overrides,
})

const googleTokens = () => ({
    accessToken: 'access', accessTokenExpiryDate: Date.now() + LIFETIME_SECONDS * 1000, projectId: 'a-project'
})

let gatewayUrl

const startGateway = async () => {
    const app = express()
    app.post(GOOGLE_TOKEN_PATH, googleTokenRoute(createGoogleTokenExchange()))
    const server = await listen(app)
    gatewayUrl = `http://127.0.0.1:${server.address().port}${GOOGLE_TOKEN_PATH}`
    return {close: () => new Promise(resolve => server.close(resolve))}
}

const requestToken = async (form, headers = {}) => {
    const response = await fetch(gatewayUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            ...headers
        },
        body: new URLSearchParams(form).toString()
    })
    return {status: response.status, headers: response.headers, body: await response.json()}
}

async function startUpstream() {
    const app = express()
    app.use(express.json(), express.urlencoded({extended: false}))
    const stub = {}
    app.post('/sessions/api-key-authenticate', (req, res) => {
        stub.workerLookups.push(req.body.apiKey)
        stub.activeKeys.has(req.body.apiKey)
            ? res.json({username: ALICE.username, sessionId: req.body.apiKey === SESSION_KEY ? 'session-1' : 'session-2', workerType: 'sandbox'})
            : res.status(401).json({})
    })
    app.post('/tasks/api-key-authenticate', (req, res) => {
        req.body.apiKey === TASK_KEY
            ? res.json({username: ALICE.username, taskId: 'task-1'})
            : res.status(401).json({})
    })
    app.get('/info', (req, res) => {
        req.query.username === ALICE.username ? res.json({...ALICE, googleTokens: stub.googleTokens}) : res.status(404).json({})
    })
    app.post('/google/refresh-access-token', (req, res) => {
        stub.refreshedFor.push(JSON.parse(req.headers['sepal-user']).username)
        stub.duringRefresh?.()
        if (stub.refreshFails) {
            res.status(500).json({message: 'Google is down'})
        } else {
            stub.googleTokens ? res.json(stub.googleTokens) : res.status(204).end()
        }
    })
    const server = await listen(app)
    return Object.assign(stub, {
        address: `127.0.0.1:${server.address().port}`,
        close: () => new Promise(resolve => server.close(resolve))
    })
}

// node:test may run a root-level before hook while this file is still being evaluated, so the hooks
// are registered after the helpers they call.
let gateway

before(async () => {
    configureNoLogging()
    gateway = await startGateway()
})

after(async () => {
    await Promise.all([gateway.close(), upstream.close()])
})
