import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {currentStore, initStore} from '~/store'
import {Input} from '~/widget/input'
import {Keybinding} from '~/widget/keybinding'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let root, container, store, previousStore

beforeEach(() => {
    previousStore = currentStore()
    store = createStore(() => ({dimensions: {width: 1024, height: 768}}))
    initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    initStore(previousStore)
})

const show = element => act(() => root.render(<Provider store={store}>{element}</Provider>))

// The autocomplete attribute is what browsers and password managers read to tell a username field
// from a new-password one, so the token a caller asks for has to reach the DOM verbatim.
describe('Input autocomplete', () => {
    const render = props => show(<Input value='' onChange={() => {}} {...props}/>)

    const autocomplete = () => container.querySelector('input').getAttribute('autocomplete')

    it('is off by default', () => {
        render({})
        expect(autocomplete()).toBe('off')
    })

    it('is on when enabled', () => {
        render({autoComplete: true})
        expect(autocomplete()).toBe('on')
    })

    it('passes a token such as username through verbatim', () => {
        render({autoComplete: 'username'})
        expect(autocomplete()).toBe('username')
    })

    it('passes new-password through verbatim', () => {
        render({autoComplete: 'new-password', type: 'password'})
        expect(autocomplete()).toBe('new-password')
    })
})

describe('Input search clear button', () => {
    let root
    let container

    const render = props => act(() => root.render(<Input type='search' onChange={() => {}} {...props}/>))

    const clearButton = () => container.querySelector('button')

    beforeEach(() => {
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
    })

    it('shows the clear button only once the box has text', () => {
        render({value: ''})
        expect(clearButton()).toBeNull()

        render({value: 'kenya'})
        expect(clearButton()).not.toBeNull()
    })

    it('clears the box once it has text', () => {
        const onChange = vi.fn()
        render({value: 'kenya', onChange})

        act(() => clearButton().click())

        expect(onChange).toHaveBeenCalledWith({target: {value: ''}})
    })
})

describe('Input caret keys', () => {
    const render = ({value, onKey}) => show(
        <Keybinding keymap={{Home: onKey, End: onKey}}>
            <Input value={value} onChange={() => {}}/>
        </Keybinding>
    )

    const press = key => act(() => container.querySelector('input').dispatchEvent(
        new KeyboardEvent('keydown', {key, code: key, bubbles: true})
    ))

    it('keeps Home and End from the keybindings while it has text', () => {
        const onKey = vi.fn()
        render({value: 'text', onKey})

        press('Home')
        press('End')

        expect(onKey).not.toHaveBeenCalled()
    })

    it('leaves Home and End to the keybindings while it is empty', () => {
        const onKey = vi.fn()
        render({value: '', onKey})

        press('Home')
        press('End')

        expect(onKey).toHaveBeenCalledTimes(2)
    })
})
