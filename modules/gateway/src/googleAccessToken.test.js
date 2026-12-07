import assert from 'node:assert/strict'
import {before, beforeEach, describe, mock, test} from 'node:test'

import {filter, finalize, firstValueFrom, of, Subject} from 'rxjs'

import {ACCOUNT_MANAGEMENT_ROLE} from '#sepal/currentUser'
import {GOOGLE_ACCESS_TOKEN_ADDED, GOOGLE_ACCESS_TOKEN_REMOVED, GOOGLE_ACCESS_TOKEN_UPDATED, USER_DOWN, USER_UP} from '#sepal/event/definitions'
import {configureNoLogging} from '#sepal/log'

let refreshResponse$
let refreshStarted
let backendUser
let backendResponse$
let backendLoadStarted
let refreshRequests
let revokeRequests

mock.module('#sepal/httpClient', {
    exports: {
        get$: () => {
            backendLoadStarted.resolve()
            return backendResponse$ ?? of({body: backendUser})
        },
        postJson$: url => {
            if (url.endsWith('/google/revoke-access')) {
                revokeRequests++
                return of({body: backendUser})
            }
            assert.ok(url.endsWith('/google/refresh-access-token'), `Unexpected POST: ${url}`)
            refreshRequests++
            refreshStarted.resolve()
            return refreshResponse$
        }
    }
})

const {initializeGoogleAccessTokenRefresher} = await import('./googleAccessToken.js')
const {GoogleAccessTokenMiddleware} = await import('./googleAccessTokenMiddleware.js')
const {UserStore} = await import('./userStore.js')

const oldTokens = {accessToken: 'old-token', accessTokenExpiryDate: 1}
const newTokens = () => ({accessToken: 'new-token', accessTokenExpiryDate: Date.now() + 3600000})
const admin = () => ({
    id: 1, username: 'alice', status: 'ACTIVE', admin: true, roles: ['application_admin'],
    name: 'Alice', revision: 1, googleTokens: oldTokens
})
const demoted = () => ({...admin(), admin: false, roles: [], name: 'Updated Alice', revision: 2})
const reconnected = () => ({...demoted(), googleTokens: newTokens()})

before(() => configureNoLogging())

beforeEach(() => {
    refreshResponse$ = new Subject()
    refreshStarted = Promise.withResolvers()
    backendUser = admin()
    backendResponse$ = undefined
    backendLoadStarted = Promise.withResolvers()
    refreshRequests = 0
    revokeRequests = 0
})

// A refresh answer describes the grant the refresh started from. A reconnect that reached the cache meanwhile is newer
// and is kept, even at the revision it was cached with.
for (const revoked of [false, true]) {
    test(`a late ${revoked ? 'revoked' : 'refreshed'} answer keeps a grant connected meanwhile`, async () => {
        const {store} = fixture()
        const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)
        const reconnected = {accessToken: 'reconnected', accessTokenExpiryDate: Date.now() + 3600000}

        const pending = googleAccessTokenMiddleware(req, response(), mock.fn())
        await refreshStarted.promise
        await firstValueFrom(store.setUser$({...demoted(), googleTokens: reconnected}))
        completeRefresh(revoked)
        await pending

        assert.deepEqual((await firstValueFrom(store.getUser$('alice'))).googleTokens, reconnected)
        assert.deepEqual(JSON.parse(req.headers['sepal-user']).googleTokens, reconnected)
    })
}

for (const revoked of [false, true]) {
    const result = revoked ? 'revoked' : 'refreshed'

    describe(`Google tokens ${result} after administrator demotion`, () => {
        test('foreground refresh preserves current cache and forwarded roles', async () => {
            const {store, events} = fixture()
            const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
            const res = response()
            const next = mock.fn()
            const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

            const pending = googleAccessTokenMiddleware(req, res, next)
            await refreshStarted.promise
            await firstValueFrom(store.setUser$(demoted()))
            events.length = 0
            const googleTokens = completeRefresh(revoked)
            await pending

            assert.equal(next.mock.callCount(), 1)
            assert.equal(res.status.mock.callCount(), 0)
            assertCurrentIdentity(JSON.parse(req.headers['sepal-user']), googleTokens)
            assert.deepEqual(await firstValueFrom(store.getUser$('alice')), cached({...demoted(), googleTokens}))
            assertTokenEvents(events, revoked)
        })

        test('background refresh preserves current cache and emitted roles', async t => {
            const {store, event$, events} = fixture()
            t.after(() => {
                event$.next({type: USER_DOWN, data: {user: demoted()}})
                event$.complete()
            })
            initializeGoogleAccessTokenRefresher({userStore: store, event$})

            event$.next({type: USER_UP, data: {user: admin()}})
            await refreshStarted.promise
            await firstValueFrom(store.setUser$(demoted()))
            events.length = 0
            const tokenEvent = revoked ? GOOGLE_ACCESS_TOKEN_REMOVED : GOOGLE_ACCESS_TOKEN_UPDATED
            const finished = firstValueFrom(event$.pipe(filter(({type}) => type === tokenEvent)))
            const googleTokens = completeRefresh(revoked)
            await finished

            assert.deepEqual(await firstValueFrom(store.getUser$('alice')), cached({...demoted(), googleTokens}))
            assertTokenEvents(events, revoked)
        })
    })
}

for (const cacheWriteFails of [false, true]) {
    test(`a delayed 204 preserves a newer Google connection ${cacheWriteFails ? 'after a cache write failure' : 'in the forwarded request and cache'}`, async () => {
        const {store, redis, events} = fixture()
        const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
        const next = mock.fn()
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)
        const current = reconnected()
        const reconnect = async () => {
            await firstValueFrom(store.setUser$(current))
            events.length = 0
        }

        const pending = googleAccessTokenMiddleware(req, response(), next)
        await refreshStarted.promise
        if (cacheWriteFails) {
            const compareAndSet = redis.eval
            redis.eval = async () => {
                redis.eval = compareAndSet
                await reconnect()
                throw new Error('Redis write failed')
            }
        } else {
            await reconnect()
        }
        completeRefresh(true)
        await pending

        assert.equal(next.mock.callCount(), 1)
        assertCurrentIdentity(JSON.parse(req.headers['sepal-user']), current.googleTokens)
        assert.deepEqual(await firstValueFrom(store.getUser$('alice')), current)
        assert.deepEqual(events, [])
    })
}

test('a background refresh returning 204 preserves a newer Google connection', {timeout: 5000}, async t => {
    const {store, event$, events} = fixture()
    const current = reconnected()
    const finished = Promise.withResolvers()
    const updateGoogleTokens$ = store.updateGoogleTokens$
    t.mock.method(store, 'updateGoogleTokens$', update => updateGoogleTokens$(update).pipe(
        finalize(finished.resolve)
    ))
    t.after(() => {
        event$.next({type: USER_DOWN, data: {user: current}})
        event$.complete()
    })
    initializeGoogleAccessTokenRefresher({userStore: store, event$})

    event$.next({type: USER_UP, data: {user: admin()}})
    await refreshStarted.promise
    await firstValueFrom(store.setUser$(current))
    events.length = 0
    completeRefresh(true)
    await finished.promise

    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), current)
    assert.deepEqual(events, [])
})

test('a demotion between the cache read and write causes a retry', async () => {
    const {store, redis, events} = fixture()
    const compareAndSet = redis.eval
    let firstAttempt = true
    redis.eval = mock.fn(async (...args) => {
        if (firstAttempt) {
            firstAttempt = false
            await firstValueFrom(store.setUser$(demoted()))
            events.length = 0
        }
        return compareAndSet(...args)
    })
    const googleTokens = newTokens()

    const user = await firstValueFrom(store.updateGoogleTokens$({username: 'Alice', previousGoogleTokens: oldTokens, googleTokens}))

    assert.deepEqual(user, {...demoted(), googleTokens})
    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), user)
    assertTokenEvents(events, false)
})

test('adding tokens preserves other user fields and announces the addition', async () => {
    const initial = cached({...demoted(), googleTokens: undefined})
    const {store, events} = fixture(initial)
    const googleTokens = newTokens()

    const user = await firstValueFrom(store.updateGoogleTokens$({username: 'alice', previousGoogleTokens: undefined, googleTokens}))

    assert.deepEqual(user, {...initial, googleTokens})
    assert.deepEqual(events.map(({type}) => type), ['userUpdated', GOOGLE_ACCESS_TOKEN_ADDED])
})

test('a missing cache record reloads current backend identity instead of recreating the old snapshot', async () => {
    const {store, redis} = fixture()
    redis.values.clear()
    backendUser = demoted()

    const user = await firstValueFrom(store.updateGoogleTokens$({
        username: 'alice', previousGoogleTokens: oldTokens, googleTokens: newTokens()
    }))

    assert.deepEqual(user, backendUser)
    assert.equal(redis.eval.mock.callCount(), 0)
    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), backendUser)
})

test('a delayed initial cache fill cannot overwrite a demotion', async () => {
    const {store, redis, events} = fixture()
    redis.values.clear()
    backendResponse$ = new Subject()

    const pending = firstValueFrom(store.updateGoogleTokens$({
        username: 'alice', previousGoogleTokens: oldTokens, googleTokens: newTokens()
    }))
    await backendLoadStarted.promise
    await firstValueFrom(store.setUser$(demoted()))
    events.length = 0
    backendResponse$.next({body: admin()})
    backendResponse$.complete()

    assert.deepEqual(await pending, demoted())
    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), demoted())
    assert.deepEqual(events, [])
})

test('a failed refresh forwards current roles instead of the pre-refresh snapshot', async () => {
    const {store} = fixture()
    const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
    const next = mock.fn()
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

    const pending = googleAccessTokenMiddleware(req, response(), next)
    await refreshStarted.promise
    await firstValueFrom(store.setUser$(demoted()))
    refreshResponse$.error(new Error('Google unavailable'))
    await pending

    assert.equal(next.mock.callCount(), 1)
    assertCurrentIdentity(JSON.parse(req.headers['sepal-user']), oldTokens)
    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), demoted())
})

test('a refresh during which the user is locked does not forward the request', async () => {
    const {store} = fixture()
    const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
    const res = response()
    const next = mock.fn()
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

    const pending = googleAccessTokenMiddleware(req, res, next)
    await refreshStarted.promise
    await firstValueFrom(store.setUser$({...demoted(), status: 'LOCKED', revision: 3}))
    completeRefresh(false)
    await pending

    assert.equal(next.mock.callCount(), 0)
    assert.deepEqual(res.status.mock.calls[0].arguments, [401])
    assert.equal(req.headers['sepal-user'], undefined)
})

for (const outcome of ['refreshed', 'revoked', 'refresh failed', 'cache write failed']) {
    test(`an api-key request stays non-admin after a foreground refresh: ${outcome}`, async () => {
        const owner = {...admin(), systemUser: true}
        const {store, redis} = fixture(owner)
        const req = {
            authenticatedWithApiKey: true,
            headers: {
                'sepal-user': JSON.stringify({...owner, roles: [], admin: false, systemUser: false}),
                'sepal-session': JSON.stringify({sessionId: 's-admin', workerType: 'sandbox'})
            },
            originalUrl: '/api/gee/job'
        }
        const next = mock.fn()
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

        const pending = googleAccessTokenMiddleware(req, response(), next)
        await refreshStarted.promise
        if (outcome === 'cache write failed') {
            redis.eval = async () => { throw new Error('Redis write failed') }
        }
        if (outcome === 'refresh failed') {
            refreshResponse$.error(new Error('Google unavailable'))
        }
        const googleTokens = outcome === 'refresh failed'
            ? oldTokens
            : completeRefresh(outcome === 'revoked')
        await pending

        assert.equal(next.mock.callCount(), 1)
        assertCurrentIdentity(JSON.parse(req.headers['sepal-user']), googleTokens, [])
        assert.equal(JSON.parse(req.headers['sepal-user']).systemUser, false)
        const cachedOwner = await firstValueFrom(store.getUser$(owner.username))
        assert.partialDeepStrictEqual(cachedOwner, {roles: owner.roles, admin: true, systemUser: true})
        assert.deepEqual(cachedOwner.googleTokens, ['refreshed', 'revoked'].includes(outcome) ? googleTokens : oldTokens)
    })
}

for (const revoked of [false, true]) {
    test(`a failed cache write forwards ${revoked ? 'revoked' : 'refreshed'} tokens with current roles`, async () => {
        const {store, redis} = fixture()
        const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
        const res = response()
        const next = mock.fn()
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

        const pending = googleAccessTokenMiddleware(req, res, next)
        await refreshStarted.promise
        await firstValueFrom(store.setUser$(demoted()))
        redis.eval = async () => { throw new Error('Redis write failed') }
        const googleTokens = completeRefresh(revoked)
        await pending

        assert.equal(next.mock.callCount(), 1)
        assert.equal(res.status.mock.callCount(), 0)
        assertCurrentIdentity(JSON.parse(req.headers['sepal-user']), googleTokens)
        assert.deepEqual(await firstValueFrom(store.getUser$('alice')), demoted())
    })

    test(`a failed cache write forwards a grant connected meanwhile instead of the late ${revoked ? 'revoked' : 'refreshed'} answer`, async () => {
        const {store, redis} = fixture()
        const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)
        const reconnected = {accessToken: 'reconnected', accessTokenExpiryDate: Date.now() + 3600000}

        const pending = googleAccessTokenMiddleware(req, response(), mock.fn())
        await refreshStarted.promise
        redis.eval = async () => {
            redis.values.set('user:alice', JSON.stringify({...demoted(), googleTokens: reconnected}))
            throw new Error('Redis write failed')
        }
        completeRefresh(revoked)
        await pending

        assert.deepEqual(JSON.parse(req.headers['sepal-user']).googleTokens, reconnected)
    })
}

for (const temporary of [false, true]) {
    test(`a failed cache write with ${temporary ? 'temporarily' : 'persistently'} unavailable current identity does not forward`, async () => {
        const {store, redis} = fixture()
        const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
        const res = response()
        const next = mock.fn()
        const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

        const pending = googleAccessTokenMiddleware(req, res, next)
        await refreshStarted.promise
        const get = redis.get
        redis.eval = async () => {
            redis.get = async () => {
                if (temporary) {
                    redis.get = get
                }
                throw new Error('Redis unavailable')
            }
            throw new Error('Redis write failed')
        }
        completeRefresh(false)
        await pending

        assert.equal(next.mock.callCount(), 0)
        assert.deepEqual(res.status.mock.calls[0].arguments, [500])
        assert.equal(res.end.mock.callCount(), 1)
    })
}

test('a refresh failure with unavailable current identity does not forward the request', async () => {
    const {store, redis} = fixture()
    const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
    const res = response()
    const next = mock.fn()
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

    const pending = googleAccessTokenMiddleware(req, res, next)
    await refreshStarted.promise
    redis.get = async () => { throw new Error('Redis unavailable') }
    refreshResponse$.error(new Error('Google unavailable'))
    await pending

    assert.equal(next.mock.callCount(), 0)
    assert.deepEqual(res.status.mock.calls[0].arguments, [500])
    assert.equal(res.end.mock.callCount(), 1)
})

// The user module has already cleared the grant Google rejected. Revoking afterwards would revoke whatever grant is
// current by then, which can be one the user connected since.
test('a refresh the user module answers without tokens revokes nothing more', async () => {
    const {store} = fixture()
    const req = {headers: {'sepal-user': JSON.stringify(admin())}, originalUrl: '/api/gee/job'}
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

    const pending = googleAccessTokenMiddleware(req, response(), mock.fn())
    await refreshStarted.promise
    completeRefresh(true)
    await pending

    assert.equal(revokeRequests, 0)
    assert.equal((await firstValueFrom(store.getUser$('alice'))).googleTokens, undefined)
})

test('a request with valid Google tokens needs no refresh', async () => {
    const user = {...admin(), googleTokens: newTokens()}
    const {store} = fixture(user)
    const req = {headers: {'sepal-user': JSON.stringify(user)}, originalUrl: '/api/gee/job'}
    const next = mock.fn()
    const {googleAccessTokenMiddleware} = GoogleAccessTokenMiddleware(store)

    await googleAccessTokenMiddleware(req, response(), next)

    assert.equal(next.mock.callCount(), 1)
    assert.equal(refreshRequests, 0)
    assert.deepEqual(await firstValueFrom(store.getUser$('alice')), user)
})

const completeRefresh = revoked => {
    const googleTokens = revoked ? undefined : newTokens()
    refreshResponse$.next({statusCode: revoked ? 204 : 200, body: googleTokens})
    refreshResponse$.complete()
    return googleTokens
}

const assertCurrentIdentity = (user, googleTokens, roles = [ACCOUNT_MANAGEMENT_ROLE]) => {
    assert.equal(user.username, 'alice')
    assert.equal(user.admin, false)
    assert.deepEqual(user.roles, roles)
    assert.deepEqual(user.googleTokens, googleTokens)
}

const assertTokenEvents = (events, revoked) => {
    assert.deepEqual(events.map(({type}) => type), [
        'userUpdated', revoked ? GOOGLE_ACCESS_TOKEN_REMOVED : GOOGLE_ACCESS_TOKEN_UPDATED
    ])
    for (const {data: {user}} of events) {
        assert.equal(user.admin, false)
        assert.deepEqual(user.roles, [])
    }
}

const cached = user => JSON.parse(JSON.stringify(user))

const response = () => ({
    status: mock.fn(),
    end: mock.fn()
})

const fixture = (initial = admin()) => {
    const event$ = new Subject()
    const events = []
    event$.subscribe(event => events.push(event))
    const values = new Map([[`user:${initial.username}`, JSON.stringify(initial)]])
    const redis = {
        values,
        get: async key => values.get(key) ?? null,
        set: async (key, value, options) => {
            const previous = values.get(key) ?? null
            if (options?.NX && previous !== null) {
                return null
            }
            values.set(key, value)
            return options?.GET ? previous : 'OK'
        },
        eval: mock.fn(async (_script, {keys: [key], arguments: [expected, replacement]}) => {
            if (values.get(key) !== expected) {
                return 0
            }
            values.set(key, replacement)
            return 1
        })
    }
    return {store: UserStore(redis, event$), redis, event$, events}
}
