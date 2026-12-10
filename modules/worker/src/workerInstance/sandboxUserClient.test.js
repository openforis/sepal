import assert from 'node:assert/strict'
import {afterEach, describe, mock, test} from 'node:test'

import {assertMatches} from '#sepal/testSupport/assert'

import {createSandboxUserClient} from './sandboxUserClient.js'

describe('createSandboxUserClient.sandboxUser', () => {
    afterEach(() => {
        mock.restoreAll()
    })

    test('GETs the user\'s key and the shared ADC confirmation as an admin', async () => {
        const user = {publicKey: PUBLIC_KEY, sharedGoogleAdc: true}
        global.fetch = mock.fn(async () => jsonResponse(200, user))
        const client = createSandboxUserClient({userUrl: 'http://user/', sepalUser: 'sepaladmin'})

        const sandboxUser = await client.sandboxUser('alice')

        assert.deepEqual(sandboxUser, user)
        const [url, init] = global.fetch.mock.calls[0].arguments
        assert.equal(url, 'http://user/sandbox-user?username=alice&sharedGoogleAdc=true')
        assertMatches(JSON.parse(init.headers['sepal-user']), {username: 'sepaladmin', roles: ['application_admin']})
    })

    test('refuses to provision without an ADC confirmation from User', async () => {
        global.fetch = mock.fn(async () => jsonResponse(200, {publicKey: PUBLIC_KEY}))

        await assert.rejects(createSandboxUserClient({}).sandboxUser('alice'), /did not publish/)
    })

    test('throws when the user module has no key for the user', async () => {
        global.fetch = mock.fn(async () => textResponse(404, '{"message":"SSH public key not found"}'))

        await assert.rejects(createSandboxUserClient({}).sandboxUser('alice'), /alice: 404/)
    })
})

const PUBLIC_KEY = 'ssh-rsa AAAAB3NzaC1yc2E Sandbox key for alice'

const textResponse = (status, text) => ({ok: status < 300, status, text: async () => text})

const jsonResponse = (status, body) => ({ok: status < 300, status, json: async () => body})
