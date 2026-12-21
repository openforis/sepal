import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {ThemeSelector} from '~/app/preferences/themeSelector'
import {initStore} from '~/store'
import lookStyles from '~/style/look.module.css'
import {themeManager} from '~/theme'
import {useEnglishCatalog} from '~test/scopedCatalog.test.fixtures'

useEnglishCatalog()

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const THEME_KEY = 'sepal:theme'

describe('the landing theme selector', () => {
    let root, container, restoreStore, storedTheme, previousPreference

    beforeEach(() => {
        storedTheme = localStorage.getItem(THEME_KEY)
        previousPreference = themeManager.preference
        themeManager.setPreference('dark')
    })
    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        restoreStore()
        themeManager.setPreference(previousPreference)
        storedTheme === null ? localStorage.removeItem(THEME_KEY) : localStorage.setItem(THEME_KEY, storedTheme)
    })

    it('shows the active theme as selected', () => {
        render()

        expect(isHighlighted(themeButton('moon'))).toBe(true)
        expect(isHighlighted(themeButton('sun'))).toBe(false)
        expect(isHighlighted(themeButton('circle-half-stroke'))).toBe(false)
    })

    it('switches the theme and shows the choice as selected', () => {
        render()

        act(() => themeButton('sun').click())

        expect(themeManager.preference).toBe('light')
        expect(isHighlighted(themeButton('sun'))).toBe(true)
        expect(isHighlighted(themeButton('moon'))).toBe(false)
    })

    const render = () => {
        const store = createStore((state = {dimensions: {width: 1280, height: 800}}) => state)
        restoreStore = initStore(store)
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        act(() => root.render(
            <Provider store={store}>
                <ThemeSelector/>
            </Provider>
        ))
    }

    const themeButton = icon =>
        container.querySelector(`button:has([data-icon=${icon}])`)
})

const isHighlighted = button => button.classList.contains(lookStyles.highlight)
