import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {after, before, beforeEach, describe, mock, test} from 'node:test'

import express from 'express'

import {configureNoLogging} from '#sepal/log'

// The Google token exchange over real HTTP, posted as google-auth's external_account_authorized_user credentials post
// it, through the real route and module clients, to stand-ins for the worker module, which knows `SESSION_KEY` as a
// session of `ALICE`, task-manager, which knows `TASK_KEY` as one of her tasks, and the user module, which refreshes
// her Google grant.

const SESSION_KEY = 'session-key'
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
        upstream.refreshedFor = []
    })

    test('answers with the session owner\'s access token, never to be cached', async () => {
        const response = await requestToken({refresh_token: SESSION_KEY})

        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        assert.equal(response.body.access_token, 'access')
        assert.equal(response.body.token_type, 'Bearer')
        assert.ok(response.body.expires_in > LIFETIME_SECONDS - 60 && response.body.expires_in <= LIFETIME_SECONDS)
        assert.deepEqual(Object.keys(response.body).sort(), ['access_token', 'expires_in', 'token_type'])
        assert.deepEqual(upstream.refreshedFor, [ALICE.username])
    })

    test('answers a task key with its owner\'s access token too', async () => {
        const response = await requestToken({refresh_token: TASK_KEY})

        assert.equal(response.status, 200)
        assert.equal(response.body.access_token, 'access')
        assert.deepEqual(upstream.refreshedFor, [ALICE.username])
    })

    test('refuses a key no module knows, without refreshing anything', async () => {
        const response = await requestToken({refresh_token: 'another-key'})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_grant')
        assert.match(response.body.error_description, /no longer valid/)
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('refuses with an explanation when no Google account is connected', async () => {
        upstream.googleTokens = null

        const response = await requestToken({refresh_token: SESSION_KEY})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_grant')
        assert.match(response.body.error_description, /Google account/)
    })

    test('reports a failing user module as temporary', async () => {
        upstream.refreshFails = true

        const response = await requestToken({refresh_token: SESSION_KEY})

        assert.equal(response.status, 503)
        assert.equal(response.body.error, 'temporarily_unavailable')
    })

    // The route reads no session and no forwarded identity: the key is its only authority.
    test('refuses a request without a key, whoever it claims to come from', async () => {
        const response = await requestToken({refresh_token: ''}, {'sepal-user': JSON.stringify(ALICE)})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'invalid_request')
        assert.deepEqual(upstream.refreshedFor, [])
    })

    test('refuses any other grant', async () => {
        const response = await requestToken({grant_type: 'client_credentials', refresh_token: SESSION_KEY})

        assert.equal(response.status, 400)
        assert.equal(response.body.error, 'unsupported_grant_type')
        assert.deepEqual(upstream.refreshedFor, [])
    })
})

const googleTokens = () => ({
    accessToken: 'access', accessTokenExpiryDate: Date.now() + LIFETIME_SECONDS * 1000, projectId: 'a-project'
})

let gatewayUrl

const startGateway = async () => {
    const app = express()
    app.post('/token', googleTokenRoute(createGoogleTokenExchange()))
    const server = await listen(app)
    gatewayUrl = `http://127.0.0.1:${server.address().port}/token`
    return {close: () => new Promise(resolve => server.close(resolve))}
}

const requestToken = async (form, headers = {}) => {
    const response = await fetch(gatewayUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Authorization': `Basic ${Buffer.from('sepal:placeholder').toString('base64')}`,
            ...headers
        },
        body: new URLSearchParams({grant_type: 'refresh_token', ...form}).toString()
    })
    return {status: response.status, headers: response.headers, body: await response.json()}
}

async function startUpstream() {
    const app = express()
    app.use(express.json(), express.urlencoded({extended: false}))
    const stub = {}
    app.post('/sessions/api-key-authenticate', (req, res) => {
        req.body.apiKey === SESSION_KEY
            ? res.json({username: ALICE.username, sessionId: 'session-1', workerType: 'sandbox'})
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
