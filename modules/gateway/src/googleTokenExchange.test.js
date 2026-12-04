import assert from 'node:assert/strict'
import {beforeEach, describe, test} from 'node:test'

import {GoogleTokenExchange, GoogleTokenRefused} from './googleTokenExchange.js'

// An API key is exchanged for its owner's Google access token. The module that issued the key knows whose it is, and
// the user module knows the owner's status and Google grant, which it refreshes when due; both are fakes here whose
// state a test can change while the user module refreshes the grant.

describe('exchanging an API key for a Google access token', () => {
    let keys
    let users
    let duringRefresh

    beforeEach(() => {
        keys = new Map([[API_KEY, {username: OWNER, context: {sessionId: 'session-1', workerType: 'sandbox'}}]])
        users = new Map([[OWNER, {username: OWNER, status: 'ACTIVE', googleTokens: GOOGLE_TOKENS}]])
        duringRefresh = async () => {}
    })

    test('answers with the owner\'s access token and its remaining lifetime', async () => {
        const token = await exchange().exchange(API_KEY)

        assert.deepEqual(token, {accessToken: GOOGLE_TOKENS.accessToken, expiresIn: 3000})
    })

    test('refuses a key no module knows', async () => {
        await assert.rejects(exchange().exchange('another-key'), refusal(/no longer valid/))
    })

    test('refuses the key of an owner who is no longer active', async () => {
        users.set(OWNER, {...users.get(OWNER), status: 'LOCKED'})

        await assert.rejects(exchange().exchange(API_KEY), refusal(/active/))
    })

    test('refuses when the owner has no Google account connected', async () => {
        users.set(OWNER, {...users.get(OWNER), googleTokens: null})

        await assert.rejects(exchange().exchange(API_KEY), refusal(/Google account/))
    })

    test('refuses once the key was revoked while the grant was being refreshed', async () => {
        duringRefresh = async () => keys.delete(API_KEY)

        await assert.rejects(exchange().exchange(API_KEY), refusal(/no longer valid/))
    })

    // The user module's answer to the refresh can be overtaken by a disconnect or a reconnect; the grant the account
    // holds afterwards is the one that counts.
    test('refuses once the Google account was disconnected while the grant was being refreshed', async () => {
        duringRefresh = async () => users.set(OWNER, {...users.get(OWNER), googleTokens: null})

        await assert.rejects(exchange().exchange(API_KEY), refusal(/Google account/))
    })

    test('answers with the grant connected while the old one was being refreshed', async () => {
        const reconnected = {...GOOGLE_TOKENS, accessToken: 'reconnected'}
        duringRefresh = async () => users.set(OWNER, {...users.get(OWNER), googleTokens: reconnected})

        const token = await exchange().exchange(API_KEY)

        assert.equal(token.accessToken, 'reconnected')
    })

    test('refuses once the owner was locked while the grant was being refreshed', async () => {
        duringRefresh = async () => users.set(OWNER, {...users.get(OWNER), status: 'LOCKED'})

        await assert.rejects(exchange().exchange(API_KEY), refusal(/active/))
    })

    // Nothing to hand out, but no verdict on the session or the grant either: the client may try again.
    test('fails without refusing when the token the user module answers with has already expired', async () => {
        users.set(OWNER, {...users.get(OWNER), googleTokens: {...GOOGLE_TOKENS, accessTokenExpiryDate: NOW}})

        await assert.rejects(exchange().exchange(API_KEY), error => !(error instanceof GoogleTokenRefused))
    })

    const exchange = () => new GoogleTokenExchange({
        apiKeyOwner: async key => keys.get(key) ?? null,
        user: async username => users.get(username) ?? null,
        refreshGoogleTokens: async () => {
            await duringRefresh()
        },
        clock: () => new Date(NOW)
    })
})

const refusal = message => error => error instanceof GoogleTokenRefused && message.test(error.message)

const NOW = Date.parse('2026-07-01T12:00:00Z')
const OWNER = 'alice'
const API_KEY = 'api-key'
const GOOGLE_TOKENS = {accessToken: 'access', accessTokenExpiryDate: NOW + 3000 * 1000, projectId: 'a-project'}
