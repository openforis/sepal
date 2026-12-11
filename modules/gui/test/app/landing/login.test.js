// What a user sees and what is sent when logging in, over the real form, store, user module and reCAPTCHA widget.
// Only the user service and Google's reCAPTCHA script answer from here.

import {act, createElement} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {Login} from '~/app/landing/login'
import {initStore, select} from '~/store'
import {msg} from '~/translate'
import {EventShield} from '~/widget/eventShield'
import {published$} from '~/widget/notificationPublisher'
import {PortalContainer} from '~/widget/portal'
import {Recaptcha} from '~/widget/recaptcha'
import {typeInto} from '~test/accountsInteraction.test.fixtures'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LANGUAGE_KEY = 'sepal:language'
const CREDENTIALS = {username: 'someone', password: 'correct-horse'}
const TOKEN = 'a-token'

let login$, loginCalls

stubPanelApi(() => ({
    user: {
        login$: credentials => {
            loginCalls.push(credentials)
            return login$()
        }
    }
}))

let root, container, restoreStore, storedLanguage, subscription, notifications, recaptchaAnswer, script, appendChild

beforeEach(() => {
    storedLanguage = localStorage.getItem(LANGUAGE_KEY)
    localStorage.setItem(LANGUAGE_KEY, 'en')
    vi.stubGlobal('gtag', () => {})
    loginCalls = []
    login$ = () => of(null)
    notifications = []
    subscription = published$.subscribe(notification => notifications.push(notification))
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    subscription.unsubscribe()
    appendChild.mockRestore()
    vi.unstubAllGlobals()
    storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
})

describe('starting another login attempt', () => {
    beforeEach(() => {
        login$ = () => of(null)
    })

    it('clears the previous attempt error before reCAPTCHA has answered', async () => {
        await render()
        await submit()
        await answerRecaptcha()
        expect(passwordError()).not.toBeNull()

        await pressLogin()

        expect(passwordError()).toBeNull()
    })

    it('waits for reCAPTCHA before posting the credentials', async () => {
        await render()
        await submit()
        await answerRecaptcha()
        loginCalls = []

        await pressLogin()

        expect(loginCalls).toEqual([])
    })

    it('posts the credentials once reCAPTCHA answers', async () => {
        await render()
        await submit()

        await answerRecaptcha()

        expect(loginCalls).toEqual([{...CREDENTIALS, recaptchaToken: TOKEN}])
    })
})

describe('a successful login', () => {
    it('records the user as logged on', async () => {
        const user = {username: CREDENTIALS.username}
        login$ = () => of(user)
        await render()
        await submit()

        await answerRecaptcha()

        expect(select('user.currentUser')).toEqual(user)
        expect(select('user.loggedOn')).toBe(true)
    })
})

describe('a failed login', () => {
    it('tells a throttled user to wait, once however often they retry', async () => {
        login$ = () => throwError(() => ({status: 429}))
        await render()
        await submit()
        await answerRecaptcha()

        await pressLogin()
        await answerRecaptcha()

        const [first, second] = notifications
        expect(notifications).toHaveLength(2)
        expect(first).toEqual(expect.objectContaining({level: 'error', message: msg('landing.login.throttled')}))
        expect(second.group).toBe(first.group)
        expect(first.group).not.toBe(first.id)
    })

    it('reports any other failure as an authentication error, every time', async () => {
        login$ = () => throwError(() => ({status: 500}))
        await render()
        await submit()

        await answerRecaptcha()

        const [error] = notifications
        expect(notifications).toHaveLength(1)
        expect(error).toEqual(expect.objectContaining({level: 'error', message: msg('landing.login.error')}))
        expect(error.group).toBe(error.id)
    })

    it('shows an unsuccessful login as invalid credentials', async () => {
        login$ = () => of(null)
        await render()
        await submit()

        await answerRecaptcha()

        expect(passwordError()).not.toBeNull()
    })
})

// reCAPTCHA answers through the page's grecaptcha, which loads when its script does; the script is told it did.
const render = async () => {
    const answers = []
    recaptchaAnswer = () => answers.splice(0).forEach(resolve => resolve(TOKEN))
    const initialState = {
        dimensions: {width: 1280, height: 800},
        user: {login: {}}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    // The reCAPTCHA script is taken, not loaded: it is told that it loaded once the test has put grecaptcha in place.
    const attach = document.body.appendChild.bind(document.body)
    appendChild = vi.spyOn(document.body, 'appendChild').mockImplementation(node => {
        if (node.tagName === 'SCRIPT') {
            script = node
            return node
        }
        return attach(node)
    })
    act(() => root.render(
        createElement(Provider, {store},
            createElement(EventShield, null,
                createElement(PortalContainer),
                createElement(Recaptcha, {siteKey: 'site-key'},
                    createElement(Login, {onSignUp: vi.fn(), onForgotPassword: vi.fn()})
                )
            )
        )
    ))
    vi.stubGlobal('grecaptcha', {
        enterprise: {
            ready: callback => callback(),
            execute: () => new Promise(resolve => answers.push(resolve))
        }
    })
    await act(async () => script.dispatchEvent(new Event('load')))
}

const submit = async () => {
    await act(async () => {
        typeInto(inputNamed('username'), CREDENTIALS.username)
        typeInto(inputNamed('password'), CREDENTIALS.password)
    })
    await pressLogin()
}

const pressLogin = () => act(async () => container.querySelector('button[type=submit]').click())

const answerRecaptcha = () => act(async () => recaptchaAnswer())

const inputNamed = name => container.querySelector(`input[name=${name}]`)

const passwordError = () => container.querySelector('[data-feedback="error"]')
