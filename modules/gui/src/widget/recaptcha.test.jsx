import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {firstValueFrom} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {Recaptcha} from './recaptcha'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ACTIONS = ['LOGIN', 'VALIDATE_USERNAME', 'VALIDATE_EMAIL', 'SIGN_UP', 'REQUEST_PASSWORD_RESET', 'RESET_PASSWORD']

let container
let root
let recaptcha

beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    delete window.grecaptcha
    // loadSdk controls the script's load event; tests never fetch Google's code.
    const appendChild = document.body.appendChild.bind(document.body)
    vi.spyOn(document.body, 'appendChild').mockImplementation(element => {
        if (element.tagName === 'SCRIPT') {
            element.type = 'text/plain'
        }
        return appendChild(element)
    })
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.querySelectorAll('script[src*="/recaptcha/enterprise.js"]').forEach(script => script.remove())
    delete window.grecaptcha
    vi.restoreAllMocks()
})

const render = siteKey => act(() => root.render(
    <Recaptcha siteKey={siteKey} ref={instance => recaptcha = instance}>
        <input name='username'/>
    </Recaptcha>
))

const loadSdk = execute => {
    window.grecaptcha = {enterprise: {ready: callback => callback(), execute}}
    act(() => document.querySelector('script[src*="/recaptcha/enterprise.js"]').dispatchEvent(new Event('load')))
}

describe('without a configured site key', () => {
    it.each([undefined, null, '', '   ', '${GOOGLE_RECAPTCHA_SITE_KEY}', '%VITE_GOOGLE_RECAPTCHA_SITE_KEY%'])(
        'allows credential actions without loading Google for key %j', async siteKey => {
            render(siteKey)

            expect(container.querySelector('input')).not.toBeNull()
            expect(container.querySelector('.g-recaptcha')).toBeNull()
            expect(document.querySelector('script[src*="/recaptcha/enterprise.js"]')).toBeNull()
            for (const action of ACTIONS) {
                expect(await firstValueFrom(recaptcha.recaptcha$(action))).toBeUndefined()
            }
        }
    )

    it('does not execute an SDK already present on the page', async () => {
        const execute = vi.fn()
        window.grecaptcha = {enterprise: {execute}}

        render('')

        expect(await firstValueFrom(recaptcha.recaptcha$('LOGIN'))).toBeUndefined()
        expect(execute).not.toHaveBeenCalled()
    })
})

describe('with a configured site key', () => {
    it('waits for the SDK and forwards its token for each credential action', async () => {
        render('configured-site-key')

        expect(container.querySelector('input')).toBeNull()
        expect(document.querySelector('script[src*="/recaptcha/enterprise.js"]').src)
            .toBe('https://www.google.com/recaptcha/enterprise.js?render=configured-site-key')

        const execute = vi.fn(() => Promise.resolve('captcha-token'))
        loadSdk(execute)

        expect(container.querySelector('input')).not.toBeNull()
        for (const action of ACTIONS) {
            expect(await firstValueFrom(recaptcha.recaptcha$(action))).toBe('captcha-token')
            expect(execute).toHaveBeenLastCalledWith('configured-site-key', {action})
        }
    })

    it.each(['throw', 'reject'])('propagates an SDK failure (%s) instead of skipping verification', async failure => {
        const error = new Error('Invalid site key')
        const execute = () => {
            if (failure === 'throw') {
                throw error
            }
            return Promise.reject(error)
        }
        vi.spyOn(console, 'error').mockImplementation(() => {})
        render('invalid-configured-key')
        loadSdk(execute)

        await expect(firstValueFrom(recaptcha.recaptcha$('LOGIN'))).rejects.toBe(error)
    })
})
