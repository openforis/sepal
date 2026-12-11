import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {themeManager} from '~/theme'
import {CodeEditor} from '~/widget/codeEditor/codeEditor'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const THEME_STORAGE_KEY = 'sepal:theme'

describe('CodeEditor', () => {
    let preference, storedPreference, restoreStore

    beforeEach(() => {
        restoreStore = initStore(createStore((state = {dimensions: {width: 1024, height: 768}}) => state))
        preference = themeManager.preference
        storedPreference = localStorage.getItem(THEME_STORAGE_KEY)
    })

    afterEach(() => {
        restoreStore()
        themeManager.setPreference(preference)
        storedPreference === null
            ? localStorage.removeItem(THEME_STORAGE_KEY)
            : localStorage.setItem(THEME_STORAGE_KEY, storedPreference)
    })

    it('stops touching its input once unmounted, even when the theme changes', () => {
        const input = {value: 'b1 + b2', set: vi.fn(), setInvalid: vi.fn()}
        const unmount = render(input)

        unmount()
        input.set.mockClear()
        input.setInvalid.mockClear()
        themeManager.setPreference(preference === 'light' ? 'dark' : 'light')

        expect(input.setInvalid).not.toHaveBeenCalled()
        expect(input.set).not.toHaveBeenCalled()
    })
})

const render = input => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(
        <CodeEditor input={input} autoComplete={() => null} lint={() => []}/>
    ))
    return () => {
        act(() => root.unmount())
        container.remove()
    }
}
