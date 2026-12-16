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

describe('Character in a keymap', () => {
    it('takes a character typed while no text field has focus', () => {
        const typed = vi.fn()
        mount({keymap: {Character: typed}})

        const event = press('m')

        expect(typed).toHaveBeenCalledWith(event)
        expect(event.defaultPrevented).toBe(true)
    })

    it('takes a capital, typed with Shift', () => {
        const typed = vi.fn()
        mount({keymap: {Character: typed}})

        press('M', {shiftKey: true})

        expect(typed).toHaveBeenCalled()
    })

    it.each([
        ['Ctrl', {ctrlKey: true}],
        ['Alt', {altKey: true}],
        ['Meta', {metaKey: true}]
    ])('leaves a character typed with %s to the command it makes', (_modifier, modifiers) => {
        const typed = vi.fn()
        mount({keymap: {Character: typed}})

        press('f', modifiers)

        expect(typed).not.toHaveBeenCalled()
    })

    it.each([' ', 'Enter', 'ArrowDown', 'Dead'])('leaves %j, which types no character to search for, alone', key => {
        const typed = vi.fn()
        mount({keymap: {Character: typed}})

        press(key)

        expect(typed).not.toHaveBeenCalled()
    })

    it('leaves a character typed in a text field to the field', () => {
        const typed = vi.fn()
        mount({keymap: {Character: typed}})
        const field = document.body.appendChild(Object.assign(document.createElement('input'), {type: 'text'}))
        try {
            field.focus()

            const event = press('m')

            expect(typed).not.toHaveBeenCalled()
            expect(event.defaultPrevented).toBe(false)
        } finally {
            field.remove()
        }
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
