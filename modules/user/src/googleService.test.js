import assert from 'node:assert/strict'
import {beforeEach, describe, test} from 'node:test'

import {InvalidTokenError} from './googleOAuth.js'
import {GoogleService} from './googleService.js'

// Google credentials as the rest of the module sees them: what is stored, what is published, and when a
// token is old enough to be worth refreshing. The repository fake keeps its rows and applies the same
// conditional writes as the real one, so "persisted, then reloaded, then published" is observable rather than
// asserted against a call log, and a change made while Google is answering is a real change to that row.

describe('GoogleService', () => {
    let repository
    let credentialsFile
    let published
    let adcPublications
    let now

    beforeEach(() => {
        repository = aRepository()
        credentialsFile = {}
        published = []
        adcPublications = []
        now = NOW
    })

    describe('refreshGoogleTokens', () => {
        test('reports no tokens for a user who has never connected an account', async () => {
            const refreshed = await service().refreshGoogleTokens(USERNAME)

            assert.equal(refreshed, null)
            assert.equal(await storedTokens(), null)
        })

        test('leaves a token with plenty of life left alone', async () => {
            const tokens = await givenTokens(tokensExpiringIn(11 * MINUTE))

            const result = await service({googleOAuth: refusingToRefresh()}).refreshGoogleTokens(USERNAME)

            assert.deepEqual(result, tokens)
        })

        test('refreshes a token that is about to expire', async () => {
            const tokens = await givenTokens(tokensExpiringIn(9 * MINUTE))

            const result = await service().refreshGoogleTokens(USERNAME)

            const expected = {...tokens, ...REFRESHED}
            assert.deepEqual(result, expected)
            assert.deepEqual(await storedTokens(), expected)
            assert.deepEqual(credentialsFile[USERNAME], expected)
            assert.partialDeepStrictEqual(published, [{googleTokens: expected}])
            assert.deepEqual(adcPublications, [expected.projectId])
        })

        // Ten minutes is the boundary, and it counts as due.
        test('refreshes a token expiring exactly ten minutes from now', async () => {
            await givenTokens(tokensExpiringIn(10 * MINUTE))

            const result = await service().refreshGoogleTokens(USERNAME)

            assert.equal(result.accessToken, REFRESHED.accessToken)
        })

        // Google has told us the refresh token is no good; keeping it would fail on every attempt.
        test('clears the stored credentials when Google rejects the refresh token', async () => {
            await givenTokens(tokensExpiringIn(MINUTE))
            const rejecting = failingToRefresh(new InvalidTokenError('invalid_grant'))

            const result = await service({googleOAuth: rejecting}).refreshGoogleTokens(USERNAME)

            assert.equal(result, null)
            assert.equal(await storedTokens(), null)
            assert.equal(credentialsFile[USERNAME], null)
            assert.partialDeepStrictEqual(published, [{googleTokens: null}])
            assert.deepEqual(adcPublications, [null])
        })

        // Anything else is an outage, not a verdict on the token: the caller must see it.
        test('reports any other refresh failure, keeping the stored credentials', async () => {
            const stored = await givenTokens(tokensExpiringIn(MINUTE))
            const failing = failingToRefresh(new Error('google is down'))

            await assert.rejects(
                service({googleOAuth: failing}).refreshGoogleTokens(USERNAME),
                /google is down/
            )

            assert.deepEqual(await storedTokens(), stored)
            assert.deepEqual(published, [])
        })

        describe('when the grant changes while Google is answering', () => {
            test('a late success does not reconnect an account disconnected meanwhile', async () => {
                await givenTokens(tokensExpiringIn(MINUTE))
                const late = answeringAfter(() => repository.updateGoogleTokens(USERNAME, null), REFRESHED)

                const result = await service({googleOAuth: late}).refreshGoogleTokens(USERNAME)

                assert.equal(result, null)
                assert.equal(await storedTokens(), null)
                assert.deepEqual(published, [])
            })

            test('a late success answers with the grant connected meanwhile', async () => {
                await givenTokens(tokensExpiringIn(MINUTE))
                const reconnected = tokensExpiringIn(HOUR, {refreshToken: 'reconnected', accessToken: 'reconnected'})
                const late = answeringAfter(() => repository.updateGoogleTokens(USERNAME, reconnected), REFRESHED)

                const result = await service({googleOAuth: late}).refreshGoogleTokens(USERNAME)

                assert.deepEqual(result, reconnected)
                assert.deepEqual(await storedTokens(), reconnected)
            })

            test('a late rejection does not clear the grant connected meanwhile', async () => {
                await givenTokens(tokensExpiringIn(MINUTE))
                const reconnected = tokensExpiringIn(HOUR, {refreshToken: 'reconnected', accessToken: 'reconnected'})
                const late = rejectingAfter(() => repository.updateGoogleTokens(USERNAME, reconnected))

                const result = await service({googleOAuth: late}).refreshGoogleTokens(USERNAME)

                assert.deepEqual(result, reconnected)
                assert.deepEqual(await storedTokens(), reconnected)
                assert.deepEqual(published, [])
            })

            test('a late rejection does not clear the token a competing refresh just stored', async () => {
                const tokens = await givenTokens(tokensExpiringIn(MINUTE))
                const competing = {...tokens, accessToken: 'competing', accessTokenExpiryDate: NOW.getTime() + HOUR}
                const late = rejectingAfter(() => repository.updateGoogleTokens(USERNAME, competing))

                const result = await service({googleOAuth: late}).refreshGoogleTokens(USERNAME)

                assert.deepEqual(result, competing)
                assert.deepEqual(await storedTokens(), competing)
            })

            test('a late success answers with the token a competing refresh stored', async () => {
                const tokens = await givenTokens(tokensExpiringIn(MINUTE))
                const competing = {...tokens, accessToken: 'competing', accessTokenExpiryDate: NOW.getTime() + HOUR}
                const late = answeringAfter(() => repository.updateGoogleTokens(USERNAME, competing), REFRESHED)

                const result = await service({googleOAuth: late}).refreshGoogleTokens(USERNAME)

                assert.deepEqual(result, competing)
                assert.deepEqual(await storedTokens(), competing)
            })
        })
    })

    describe('disconnect', () => {
        test('revokes the grant with Google, clears it and publishes the user without it', async () => {
            const tokens = await givenTokens(tokensExpiringIn(HOUR))
            const google = revoking()

            const user = await service({googleOAuth: google}).disconnect(USERNAME)

            assert.deepEqual(google.revoked, [tokens.refreshToken])
            assert.equal(await storedTokens(), null)
            assert.equal(user.googleTokens, null)
            assert.partialDeepStrictEqual(published, [{googleTokens: null}])
        })

        test('disconnects even when Google cannot revoke the grant', async () => {
            await givenTokens(tokensExpiringIn(HOUR))

            await service({googleOAuth: revoking(() => Promise.reject(new Error('google is down')))}).disconnect(USERNAME)

            assert.equal(await storedTokens(), null)
        })

        test('disconnects a grant refreshed while Google was revoking it', async () => {
            const tokens = await givenTokens(tokensExpiringIn(MINUTE))
            const refreshed = {...tokens, accessToken: 'refreshed', accessTokenExpiryDate: NOW.getTime() + HOUR}
            const google = revoking(() => repository.updateGoogleTokens(USERNAME, refreshed))

            await service({googleOAuth: google}).disconnect(USERNAME)

            assert.equal(await storedTokens(), null)
        })

        test('keeps a grant connected while Google was revoking the previous one', async () => {
            await givenTokens(tokensExpiringIn(HOUR))
            const reconnected = tokensExpiringIn(HOUR, {refreshToken: 'reconnected', accessToken: 'reconnected'})
            const google = revoking(() => repository.updateGoogleTokens(USERNAME, reconnected))

            const user = await service({googleOAuth: google}).disconnect(USERNAME)

            assert.deepEqual(await storedTokens(), reconnected)
            assert.deepEqual(user.googleTokens, reconnected)
        })
    })

    describe('updateProject', () => {
        test('changes the project of a connected account and publishes the user', async () => {
            const tokens = await givenTokens(tokensExpiringIn(HOUR))

            await service().updateProject(USERNAME, {projectId: 'a-project', legacyProject: false})

            const expected = {...tokens, projectId: 'a-project', legacyProject: false}
            assert.deepEqual(await storedTokens(), expected)
            assert.deepEqual(credentialsFile[USERNAME], expected)
            assert.partialDeepStrictEqual(published, [{googleTokens: expected}])
            assert.deepEqual(adcPublications, ['a-project'])
        })

        test('saves the project when publication fails and rewrites ADC on token refresh', async () => {
            await givenTokens(tokensExpiringIn(MINUTE))
            await assert.rejects(service({
                publishAdc: async () => { throw new Error('home unavailable') }
            }).updateProject(USERNAME, {projectId: 'new-project'}), {statusCode: 503, message: 'Sandbox update delayed.'})
            assert.equal((await storedTokens()).projectId, 'new-project')
            assert.equal(published[0].googleTokens.projectId, 'new-project')
            assert.equal(credentialsFile[USERNAME].projectId, 'new-project')

            const refreshed = await service().refreshGoogleTokens(USERNAME)

            assert.equal(refreshed.accessToken, REFRESHED.accessToken)
            assert.deepEqual(credentialsFile[USERNAME], refreshed)
            assert.deepEqual(adcPublications, ['new-project'])
        })

        test('leaves a disconnected account disconnected', async () => {
            await service().updateProject(USERNAME, {projectId: 'a-project', legacyProject: false})

            assert.equal(await storedTokens(), null)
            assert.deepEqual(published, [])
        })
    })

    describe('saveTokens', () => {
        test('stores the tokens, then publishes the user carrying them', async () => {
            const tokens = tokensExpiringIn(HOUR)

            const user = await service().saveTokens(USERNAME, tokens)

            assert.deepEqual(await storedTokens(), tokens)
            assert.deepEqual(credentialsFile[USERNAME], tokens)
            assert.deepEqual(user.googleTokens, tokens)
            assert.deepEqual(published, [user])
        })

        test('clears them when given none', async () => {
            await givenTokens(tokensExpiringIn(HOUR))

            await service().saveTokens(USERNAME, null)

            assert.equal(await storedTokens(), null)
            assert.equal(credentialsFile[USERNAME], null)
        })

        // The database is the source of truth, and the gee module reads tokens off the user as well as
        // off the file — so a file that could not be written must not fail the request.
        test('stores and publishes even when the credentials file cannot be written', async () => {
            const tokens = tokensExpiringIn(HOUR)

            const user = await service({
                saveCredentials: async () => {
                    throw new Error('disk full')
                }
            }).saveTokens(USERNAME, tokens)

            assert.deepEqual(await storedTokens(), tokens)
            assert.deepEqual(user.googleTokens, tokens)
            assert.deepEqual(published, [user])
        })
    })

    const service = (over = {}) => new GoogleService({
        repository,
        googleOAuth: refreshingTo(REFRESHED),
        saveCredentials: async (username, tokens) => {
            credentialsFile[username] = tokens
        },
        publishUserUpdated: user => published.push(user),
        publishAdc: async user => adcPublications.push(user.googleTokens?.projectId ?? null),
        clock: () => now,
        ...over
    })

    const givenTokens = async tokens => {
        await repository.updateGoogleTokens(USERNAME, tokens)
        return storedTokens()
    }

    const storedTokens = async () => (await repository.findByUsername(USERNAME)).googleTokens

    const refreshingTo = refreshed => ({refreshAccessToken: async tokens => ({...tokens, ...refreshed})})

    // Google answers only after `meanwhile` has changed the stored grant.
    const answeringAfter = (meanwhile, refreshed) => ({
        refreshAccessToken: async tokens => {
            await meanwhile()
            return {...tokens, ...refreshed}
        }
    })

    const rejectingAfter = meanwhile => ({
        refreshAccessToken: async () => {
            await meanwhile()
            throw new InvalidTokenError('invalid_grant')
        }
    })

    // Records what it revokes, after `meanwhile` has run.
    const revoking = (meanwhile = async () => {}) => {
        const google = {
            revoked: [],
            revokeTokens: async tokens => {
                google.revoked.push(tokens.refreshToken)
                await meanwhile()
            }
        }
        return google
    }

    const failingToRefresh = error => ({
        refreshAccessToken: async () => {
            throw error
        }
    })

    const refusingToRefresh = () => ({
        refreshAccessToken: async () => {
            throw new Error('should not have been refreshed')
        }
    })

    const tokensExpiringIn = (milliseconds, over = {}) => ({
        refreshToken: 'RT', accessToken: 'AT', accessTokenExpiryDate: now.getTime() + milliseconds,
        projectId: null, legacyProject: false, ...over
    })

    const MINUTE = 60 * 1000
    const HOUR = 60 * MINUTE
    const NOW = new Date('2026-07-01T12:00:00Z')
    const USERNAME = 'bob'
    const REFRESHED = {accessToken: 'NEW', accessTokenExpiryDate: NOW.getTime() + HOUR}
})

// Keeps what it is given, so a read after a write shows the write.
const aRepository = () => {
    const users = {bob: {username: 'bob', id: 1, googleTokens: null}}
    const sameGrant = (a, b) => a != null
        && a.refreshToken === b.refreshToken
        && a.accessToken === b.accessToken
        && a.accessTokenExpiryDate === b.accessTokenExpiryDate
    return {
        findByUsername: async username => users[username] ?? null,
        updateGoogleTokens: async (username, tokens) => {
            users[username] = {...users[username], googleTokens: tokens}
        },
        updateGoogleTokensIfUnchanged: async (username, expected, tokens) => {
            const current = users[username].googleTokens
            if (!sameGrant(current, expected)) {
                return false
            }
            users[username] = {
                ...users[username],
                googleTokens: tokens && {
                    ...current, accessToken: tokens.accessToken, accessTokenExpiryDate: tokens.accessTokenExpiryDate
                }
            }
            return true
        },
        updateGoogleProject: async (username, {projectId, legacyProject}) => {
            const current = users[username].googleTokens
            if (!current) {
                return false
            }
            users[username] = {...users[username], googleTokens: {...current, projectId, legacyProject}}
            return true
        }
    }
}
