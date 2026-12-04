import assert from 'node:assert/strict'
import {test} from 'node:test'

import {ACCOUNT_MANAGEMENT_ROLE} from '#sepal/currentUser'

import {getRequestUser, setRequestUser} from './user.js'

test('API-key authentication removes admin and account-management authority without needing worker or task metadata', () => {
    const owner = {
        id: 1, username: 'alice', status: 'ACTIVE', roles: ['application_admin', ACCOUNT_MANAGEMENT_ROLE],
        admin: true, systemUser: true
    }
    const req = {headers: {}, authenticatedWithApiKey: true}

    setRequestUser(req, owner)

    assert.deepEqual(getRequestUser(req), {...owner, roles: [], admin: false, systemUser: false})
    assert.deepEqual(owner.roles, ['application_admin', ACCOUNT_MANAGEMENT_ROLE])
    assert.equal(owner.admin, true)
    assert.equal(owner.systemUser, true)
})

test('ordinary authentication grants account management without changing the cached account', () => {
    const owner = {id: 1, username: 'alice', status: 'ACTIVE', roles: []}
    const req = {headers: {}}

    setRequestUser(req, owner)
    setRequestUser(req, getRequestUser(req))

    assert.deepEqual(getRequestUser(req).roles, [ACCOUNT_MANAGEMENT_ROLE])
    assert.deepEqual(owner.roles, [])
})
