import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {LanguageSelector} from '~/app/preferences/languageSelector'
import {initStore} from '~/store'
import lookStyles from '~/style/look.module.css'
import {getLanguage, setLanguage} from '~/translate'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LANGUAGE_KEY = 'sepal:language'

describe('the landing language selector', () => {
    let root, container, restoreStore, storedLanguage, reload

    beforeEach(() => {
        storedLanguage = localStorage.getItem(LANGUAGE_KEY)
        setLanguage('en')
        reload = vi.fn()
        vi.stubGlobal('location', {...window.location, reload})
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        restoreStore()
        vi.unstubAllGlobals()
        storedLanguage === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, storedLanguage)
    })

    it('highlights the active language', () => {
        setLanguage('fr')
        render()

        expect(isHighlighted(languageButton('fr'))).toBe(true)
        expect(isHighlighted(languageButton('en'))).toBe(false)
        expect(isHighlighted(languageButton('es'))).toBe(false)
    })

    it('stores another language and reloads the page to apply it', () => {
        render()

        act(() => languageButton('es').click())

        expect(getLanguage()).toBe('es')
        expect(reload).toHaveBeenCalled()
    })

    it('does not reload when the active language is chosen again', () => {
        render()

        act(() => languageButton('en').click())

        expect(reload).not.toHaveBeenCalled()
    })

    const render = () => {
        const store = createStore((state = {dimensions: {width: 1280, height: 800}}) => state)
        restoreStore = initStore(store)
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        act(() => root.render(
            <Provider store={store}>
                <LanguageSelector/>
            </Provider>
        ))
    }

    const languageButton = code =>
        [...container.querySelectorAll('button')].find(button => button.textContent === code)
})

const isHighlighted = button => button.classList.contains(lookStyles.highlight)
