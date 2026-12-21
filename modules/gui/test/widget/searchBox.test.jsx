import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {FloatingBox} from '~/widget/floatingBox'
import {Keybinding} from '~/widget/keybinding'
import {SearchBox} from '~/widget/searchBox'
import {guiRoot} from '~test/guiRoot.test.fixtures'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('Escape in a search box', () => {
    it('clears what was typed, and goes no further', () => {
        const dialogCancel = vi.fn()
        mount({value: 'mosaic', keymap: {Escape: dialogCancel}})

        act(() => press('Escape'))

        expect(container.querySelector('input').value).toBe('')
        expect(dialogCancel).not.toHaveBeenCalled()
    })

    it('goes on to what else answers to it when there is nothing to clear', () => {
        const dialogCancel = vi.fn()
        mount({value: '', keymap: {Escape: dialogCancel}})

        act(() => press('Escape'))

        expect(dialogCancel).toHaveBeenCalled()
    })

    it('keeps the focus in a box it clears', () => {
        mount({value: 'mosaic'})
        act(() => input().focus())

        act(() => press('Escape'))

        expect(document.activeElement).toBe(input())
    })

    it('takes the focus out of a box with nothing to clear', () => {
        mount({value: ''})
        act(() => input().focus())

        act(() => press('Escape'))

        expect(document.activeElement).not.toBe(input())
    })
})

describe('ArrowDown in a search box', () => {
    it('stays with a box that has options to show', () => {
        const listDown = vi.fn()
        mount({value: '', options: [{value: 'mosaic', label: 'Mosaic'}], keymap: {ArrowDown: listDown}})

        act(() => press('ArrowDown'))

        expect(listDown).not.toHaveBeenCalled()
    })

    it('goes on to what else answers to it when the box has no options', () => {
        const listDown = vi.fn()
        mount({value: '', keymap: {ArrowDown: listDown}})

        act(() => press('ArrowDown'))

        expect(listDown).toHaveBeenCalled()
    })
})

describe('a key typed while a popup is open', () => {
    it('leaves a character to the popup, whose focus it would take', () => {
        mountUnderPopup({value: ''})
        act(() => input().blur())

        act(() => press('m'))

        expect(input().value).toBe('')
        expect(document.activeElement).not.toBe(input())
    })

    it('leaves Backspace to the popup too', () => {
        mountUnderPopup({value: 'mos'})
        act(() => input().blur())

        act(() => press('Backspace'))

        expect(input().value).toBe('mos')
        expect(document.activeElement).not.toBe(input())
    })
})

describe('a character typed while no text field has focus', () => {
    it('goes into a box that takes typing, which keeps the focus for the rest', () => {
        mount({value: 'mos', typeToSearch: true})
        act(() => input().blur())

        act(() => press('a'))

        expect(input().value).toBe('mosa')
        expect(document.activeElement).toBe(input())
    })

    it('is searched for', () => {
        vi.useFakeTimers()
        try {
            const onSearchValue = vi.fn()
            mount({value: 'mos', typeToSearch: true, onSearchValue})
            act(() => input().blur())

            act(() => press('a'))
            act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))

            expect(onSearchValue).toHaveBeenLastCalledWith('mosa')
        } finally {
            vi.useRealTimers()
        }
    })

    it('leaves a box that does not take typing alone', () => {
        mount({value: 'mos'})
        act(() => input().blur())

        act(() => press('a'))

        expect(input().value).toBe('mos')
        expect(document.activeElement).not.toBe(input())
    })
})

describe('Backspace pressed while no text field has focus', () => {
    it('erases the last character of a box that takes typing, which keeps the focus for the rest', () => {
        mount({value: 'mosa', typeToSearch: true})
        act(() => input().blur())

        act(() => press('Backspace'))

        expect(input().value).toBe('mos')
        expect(document.activeElement).toBe(input())
    })

    it('searches for what is left', () => {
        vi.useFakeTimers()
        try {
            const onSearchValue = vi.fn()
            mount({value: 'mosa', typeToSearch: true, onSearchValue})
            act(() => input().blur())

            act(() => press('Backspace'))
            act(() => vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS))

            expect(onSearchValue).toHaveBeenLastCalledWith('mos')
        } finally {
            vi.useRealTimers()
        }
    })

    it('goes on to what else answers to it when the box has nothing to erase', () => {
        const deletePoint = vi.fn()
        mount({value: '', typeToSearch: true, keymap: {Backspace: deletePoint}})
        act(() => input().blur())

        act(() => press('Backspace'))

        expect(deletePoint).toHaveBeenCalled()
        expect(document.activeElement).not.toBe(input())
    })

    it('leaves a box that does not take typing alone', () => {
        mount({value: 'mos'})
        act(() => input().blur())

        act(() => press('Backspace'))

        expect(input().value).toBe('mos')
        expect(document.activeElement).not.toBe(input())
    })
})

describe('Backspace pressed in a text field', () => {
    it('is left to the field to erase', () => {
        mount({value: 'mos', typeToSearch: true})
        act(() => input().focus())

        const event = new KeyboardEvent('keydown', {key: 'Backspace', cancelable: true})
        act(() => document.dispatchEvent(event))

        expect(event.defaultPrevented).toBe(false)
        expect(input().value).toBe('mos')
    })
})

let mounted
let container

// The other keymap is bound before the box, as a box mounted again beside a list or inside an open dialog
// is: the box then answers to the key first.
const mount = ({value, options, keymap, ...props}) => {
    const store = createStore((state = {dimensions: {width: 1200, height: 900}}) => state)
    const restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <Keybinding keymap={keymap}/>
            <SearchBox value={value} options={options} {...props}/>
        </Provider>
    ))
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
        restoreStore()
    })
}

const mountUnderPopup = ({value}) => {
    const gui = guiRoot({})
    mounted.push(gui.dispose)
    container = gui.container
    gui.render(
        <>
            <SearchBox value={value} typeToSearch/>
            <FloatingBox element={document.body}><div/></FloatingBox>
        </>
    )
}

const press = key =>
    document.dispatchEvent(new KeyboardEvent('keydown', {key}))

const input = () => container.querySelector('input')

const SEARCH_DEBOUNCE_MS = 250

beforeEach(() => {
    mounted = []
})

afterEach(() => {
    mounted.reverse().forEach(unmount => unmount())
})
