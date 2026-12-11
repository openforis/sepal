import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {Keybinding} from '~/widget/keybinding'
import {SearchBox} from '~/widget/searchBox'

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

let mounted
let container

// The other keymap is bound before the box, as a box mounted again beside a list or inside an open dialog
// is: the box then answers to the key first.
const mount = ({value, options, keymap}) => {
    const store = createStore((state = {dimensions: {width: 1200, height: 900}}) => state)
    const restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(
        <Provider store={store}>
            <Keybinding keymap={keymap}/>
            <SearchBox value={value} options={options}/>
        </Provider>
    ))
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
        restoreStore()
    })
}

const press = key =>
    document.dispatchEvent(new KeyboardEvent('keydown', {key}))

beforeEach(() => {
    mounted = []
})

afterEach(() => {
    mounted.reverse().forEach(unmount => unmount())
})
