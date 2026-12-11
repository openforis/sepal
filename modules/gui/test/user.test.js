import {legacy_createStore as createStore} from 'redux'
import {firstValueFrom, of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {notePreviousUsername, takePreviousUsername} from '~/loginSession'
import {initStore, select} from '~/store'
import {changeCurrentUserPassword$, login$, logout$, resetPassword$, startLoggedOff$} from '~/user'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {isolatePreviousUsername} from '~test/previousUsername.test.fixtures'

const RESET = {token: 't-1', password: 'new-password-123', type: 'reset', recaptchaToken: 'r'}

stubPanelApi(() => ({user: gateway.api()}))

isolatePreviousUsername()

let restoreStore, location

beforeEach(() => {
    gateway.reset()
    restoreStore = initStore(createStore((state = {}, action) => action.reduce ? action.reduce(state) : state))
    vi.stubGlobal('gtag', () => {})
})

afterEach(() => {
    restoreStore()
    vi.unstubAllGlobals()
})

describe('startLoggedOff$', () => {
    it('initializes the app logged off, whoever the browser is logged in as', async () => {
        gateway.logInAs('alice')

        await firstValueFrom(startLoggedOff$())

        expect(select('user')).toEqual({currentUser: null, initialized: true, loggedOn: false})
    })

    it('leaves the tab a note of who the browser was logged in as', async () => {
        gateway.logInAs('alice')

        await firstValueFrom(startLoggedOff$())

        expect(takePreviousUsername()).toBe('alice')
    })

    it('leaves no note when nobody is logged in', async () => {
        await firstValueFrom(startLoggedOff$())

        expect(takePreviousUsername()).toBeNull()
    })
})

describe('login$', () => {
    it('discards the note of who the browser was logged in as: the user chose this account', async () => {
        notePreviousUsername('alice')

        await firstValueFrom(login$({username: 'bob', password: 'bob-pw'}, 'r'))

        expect(takePreviousUsername()).toBeNull()
    })
})

describe('logout$', () => {
    beforeEach(() => {
        location = vi.spyOn(document, 'location', 'set').mockImplementation(() => {})
    })

    afterEach(() => location.mockRestore())

    it('discards the note of who the browser was logged in as: nothing is to be told after a logout', async () => {
        notePreviousUsername('alice')

        await firstValueFrom(logout$())

        expect(takePreviousUsername()).toBeNull()
    })

    it('reloads the app from the root to reset all state', async () => {
        gateway.logInAs('alice')

        await firstValueFrom(logout$())

        expect(location).toHaveBeenCalledWith('/')
        expect(gateway.session).toBeNull()
    })
})

describe('changeCurrentUserPassword$', () => {
    beforeEach(() => gateway.logInAs('alice'))

    it('reports success and invalidates the other sessions when the old password is right', async () => {
        const result = await firstValueFrom(changeCurrentUserPassword$({oldPassword: gateway.oldPassword, newPassword: 'new-password-123'}))

        expect(result.status).toBe('success')
        expect(gateway.otherSessionsInvalidatedFor).toEqual(['alice'])
    })

    it('reports the failure and leaves the other sessions alone when the old password is wrong', async () => {
        const result = await firstValueFrom(changeCurrentUserPassword$({oldPassword: 'wrong', newPassword: 'new-password-123'}))

        expect(result.status).toBe('failure')
        expect(gateway.otherSessionsInvalidatedFor).toEqual([])
    })
})

describe('resetPassword$', () => {
    let aliceSession

    beforeEach(() => {
        gateway.logInAs('alice')
        aliceSession = {...gateway.session}
        gateway.otherSessionsInvalidatedFor.length = 0
    })

    it('ends logged in as the reset account, in a fresh session', async () => {
        const user = await firstValueFrom(resetPassword$(RESET))

        expect(user).toEqual({username: gateway.resetUsername})
        expect(gateway.session).toMatchObject({username: gateway.resetUsername})
        expect(gateway.session.id).not.toBe(aliceSession.id)
    })

    // The login throttle could refuse a separate login, and the gateway kicks the replaced account's other
    // tabs only once the reset response has gone out, so the client must not drop the session itself.
    it('lets the reset replace the other account\'s session, without logging in or out around it', async () => {
        await firstValueFrom(resetPassword$(RESET))

        expect(gateway.logins).toBe(0)
        expect(gateway.logouts).toBe(0)
        expect(gateway.destroyedSessions).toEqual([aliceSession.id])
    })

    it('invalidates the other sessions of the reset account, not of the account replaced', async () => {
        await firstValueFrom(resetPassword$(RESET))

        expect(gateway.otherSessionsInvalidatedFor).toEqual([gateway.resetUsername])
    })

    it('keeps the note of who the browser was logged in as, so the switch is told', async () => {
        notePreviousUsername('alice')

        await firstValueFrom(resetPassword$(RESET))

        expect(takePreviousUsername()).toBe('alice')
    })

    it('leaves the current session untouched when the reset is rejected', async () => {
        gateway.resetAccepted = false

        await expect(firstValueFrom(resetPassword$(RESET))).rejects.toThrow('Invalid token')
        expect(gateway.session).toEqual(aliceSession)
        expect(gateway.destroyedSessions).toEqual([])
    })
})

// A fake of the gateway's login session as the browser sees it: a login on a session held by another
// user replaces that session (its id is destroyed, a fresh one is issued), a login on a free session
// fills it. An accepted reset logs in as the account its token belongs to; the test flips whether it is
// accepted. The browser's session must never be dropped by the client itself: the gateway kicks the
// other account's tabs only once the login response has gone out, so their reload lands as the new user.
class GatewayFake {
    oldPassword = 'old-password'
    resetUsername = 'bob'
    #nextSessionId

    reset() {
        this.session = null
        this.resetAccepted = true
        this.destroyedSessions = []
        this.logins = 0
        this.logouts = 0
        this.otherSessionsInvalidatedFor = []
        this.#nextSessionId = 1
    }

    logInAs(username) {
        if (this.session && this.session.username !== username) {
            this.destroyedSessions.push(this.session.id)
            this.session = null
        }
        this.session = {id: this.session?.id ?? `s${this.#nextSessionId++}`, username}
        return {username}
    }

    api() {
        return {
            loadCurrentUser$: () => of(this.session ? {username: this.session.username} : null),
            changePassword$: ({oldPassword}) => of(oldPassword === this.oldPassword
                ? {status: 'success', message: 'Password changed'}
                : {status: 'failure', message: 'Invalid old password'}),
            resetPassword$: () => this.resetAccepted
                ? of(this.logInAs(this.resetUsername))
                : throwError(() => new Error('Invalid token')),
            logout$: () => {
                this.logouts++
                this.session = null
                return of({status: 'success'})
            },
            login$: ({username}) => {
                this.logins++
                return of(this.logInAs(username))
            },
            invalidateOtherSessions$: () => {
                this.otherSessionsInvalidatedFor.push(this.session?.username)
                return of({status: 'success'})
            }
        }
    }
}

const gateway = new GatewayFake()
