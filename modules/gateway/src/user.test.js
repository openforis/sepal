import assert from 'node:assert/strict'
import {test} from 'node:test'

import {getRequestUser, setRequestUser} from './user.js'

test('API-key authentication removes admin authority without needing worker or task metadata', () => {
    const owner = {
        id: 1, username: 'alice', status: 'ACTIVE', roles: ['application_admin'],
        admin: true, systemUser: true
    }
    const req = {headers: {}, authenticatedWithApiKey: true}

    setRequestUser(req, owner)

    assert.deepEqual(getRequestUser(req), {...owner, roles: [], admin: false, systemUser: false})
    assert.deepEqual(owner.roles, ['application_admin'])
    assert.equal(owner.admin, true)
    assert.equal(owner.systemUser, true)
})

// A foreground refresh whose cache write failed forwards the user module's answer directly, and a user module from
// before the refresh token was kept in still answers with it.
test('a forwarded user carries no Google refresh token, whatever it was handed', () => {
    const googleTokens = {accessToken: 'access', accessTokenExpiryDate: 123, projectId: 'a-project'}
    const req = {headers: {}}

    setRequestUser(req, {id: 1, username: 'alice', status: 'ACTIVE', roles: [], googleTokens: {...googleTokens, refreshToken: 'refresh'}})

    assert.deepEqual(getRequestUser(req).googleTokens, googleTokens)
})
