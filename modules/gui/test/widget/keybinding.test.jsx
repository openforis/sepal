import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, describe, expect, it, vi} from 'vitest'

import {Keybinding} from '~/widget/keybinding'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let unmount

afterEach(() => unmount?.())

describe('Keybinding', () => {
    it('does not prevent the browser default when disabled is a function returning true at keydown', () => {
        const handler = vi.fn()
        let disabled = false
        mount({disabled: () => disabled, keymap: {'Ctrl+z': handler}})

        const whileEnabled = press('z', {ctrlKey: true})
        disabled = true
        const whileDisabled = press('z', {ctrlKey: true})

        expect(whileEnabled.defaultPrevented).toBe(true)
        expect(whileDisabled.defaultPrevented).toBe(false)
        expect(handler).toHaveBeenCalledTimes(1)
    })

    it('keeps a boolean disabled working', () => {
        const handler = vi.fn()
        mount({disabled: true, keymap: {'Ctrl+z': handler}})

        press('z', {ctrlKey: true})

        expect(handler).not.toHaveBeenCalled()
    })
})

const mount = props => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(<Keybinding {...props}/>))
    unmount = () => {
        act(() => root.unmount())
        container.remove()
    }
}

const press = (key, modifiers) => {
    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...modifiers})
    act(() => {
        document.dispatchEvent(event)
    })
    return event
}
