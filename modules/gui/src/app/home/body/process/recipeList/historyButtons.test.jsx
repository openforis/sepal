import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const world = vi.hoisted(() => ({history: undefined, undo: vi.fn(), redo: vi.fn()}))

vi.mock('~/connect', () => ({connect: () => Component => props => <Component {...props} history={world.history}/>}))
vi.mock('~/store', () => ({select: () => world.history}))
vi.mock('~/translate', () => ({
    msg: (key, values) => values?.action ? `${key}|${values.action}` : key
}))
vi.mock('~/widget/tooltip', async () => {
    const {isValidElement} = await import('react')
    const {renderToStaticMarkup} = await import('react-dom/server')
    const textOf = msg => isValidElement(msg)
        ? new DOMParser().parseFromString(renderToStaticMarkup(msg), 'text/html').body.textContent
        : msg
    return {Tooltip: ({msg, children}) => <span data-tooltip={textOf(msg)}>{children}</span>}
})
vi.mock('~/action-builder', () => ({actionBuilder: () => ({})}))
vi.mock('./listRefusals', () => ({historyRefused: () => {}}))
vi.mock('./listHistory', async importOriginal => ({
    ...await importOriginal(),
    undo: world.undo,
    redo: world.redo
}))

const {HistoryButtons} = await import('./historyButtons')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container
let unmount
let removeFocused

beforeEach(() => {
    world.history = undefined
    world.undo.mockReset()
    world.redo.mockReset()
})

afterEach(() => {
    unmount?.()
    document.activeElement?.blur?.()
    removeFocused?.()
    removeFocused = null
})

describe('HistoryButtons', () => {
    it('shows the next action in each tooltip', () => {
        world.history = {undo: [{label: 'move 1'}, {label: 'rename a'}], redo: [{label: 'new folder b'}], running: false}
        mount()

        expect(tooltipOf('rotate-left')).toBe('process.recipeList.history.undo|rename a')
        expect(tooltipOf('rotate-right')).toBe('process.recipeList.history.redo|new folder b')
    })

    it('shows no button when there is nothing to undo or redo', () => {
        mount()

        expect(container.querySelector('[data-icon="rotate-left"]')).toBeNull()
        expect(container.querySelector('[data-icon="rotate-right"]')).toBeNull()
    })

    it('shows both buttons once either stack holds an action, disabling the empty one', () => {
        world.history = {undo: [], redo: [{label: 'b'}], running: false}
        mount()

        expect(buttonOf('rotate-left').disabled).toBe(true)
        expect(tooltipOf('rotate-left')).toBe('process.recipeList.history.nothingToUndo')
        expect(buttonOf('rotate-right').disabled).toBe(false)
    })

    it('keeps the buttons visible but disabled while a request runs', () => {
        world.history = {undo: [{label: 'a'}], redo: [{label: 'b'}], running: true}
        mount()

        expect(buttonOf('rotate-left').disabled).toBe(true)
        expect(buttonOf('rotate-right').disabled).toBe(true)
    })

    it('undoes on Ctrl+Z and redoes on Ctrl+Shift+Z and Ctrl+Y', () => {
        mount()

        press('z', {ctrlKey: true})
        press('Z', {ctrlKey: true, shiftKey: true})
        press('y', {ctrlKey: true})

        expect(world.undo).toHaveBeenCalledTimes(1)
        expect(world.redo).toHaveBeenCalledTimes(2)
    })

    // Caps Lock turns the key upper case without Shift.
    it('undoes on Ctrl+Z with Caps Lock on', () => {
        mount()

        press('Z', {ctrlKey: true})

        expect(world.undo).toHaveBeenCalledTimes(1)
        expect(world.redo).not.toHaveBeenCalled()
    })

    // Caps Lock turns the key lower case with Shift, and macOS reports Cmd+Shift+Z in lower case as well.
    it.each([
        ['Ctrl+Shift+Z with Caps Lock on', 'z', {ctrlKey: true, shiftKey: true}],
        ['Cmd+Shift+Z', 'Z', {metaKey: true, shiftKey: true}],
        ['Cmd+Shift+Z reported in lower case', 'z', {metaKey: true, shiftKey: true}]
    ])('redoes on %s', (_case, key, modifiers) => {
        mount()

        press(key, modifiers)

        expect(world.redo).toHaveBeenCalledTimes(1)
        expect(world.undo).not.toHaveBeenCalled()
    })

    it.each([
        ['a text field', () => element('input')],
        ['a search field', () => element('input', {type: 'search'})],
        ['a text area', () => element('textarea')],
        ['editable content', () => element('div', {contenteditable: 'true'})]
    ])('ignores Ctrl+Z while focus is in %s', (_case, focused) => {
        mount()
        focus(focused())

        const event = press('z', {ctrlKey: true})

        expect(world.undo).not.toHaveBeenCalled()
        expect(event.defaultPrevented).toBe(false)
    })

    // Only typing has an undo of its own; a checkbox or a button keeps none.
    it.each([
        ['a checkbox', () => element('input', {type: 'checkbox'})],
        ['a radio button', () => element('input', {type: 'radio'})],
        ['a button', () => element('button')],
        ['content marked not editable', () => element('div', {contenteditable: 'false'})]
    ])('undoes on Ctrl+Z while focus is on %s', (_case, focused) => {
        mount()
        focus(focused())

        press('z', {ctrlKey: true})

        expect(world.undo).toHaveBeenCalledTimes(1)
    })

    it('ignores Ctrl+Z while a list dialog is open', () => {
        mount({dialogOpen: true})

        const event = press('z', {ctrlKey: true})

        expect(world.undo).not.toHaveBeenCalled()
        expect(event.defaultPrevented).toBe(false)
    })
})

const mount = props => {
    container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(<HistoryButtons {...props}/>))
    unmount = () => {
        act(() => root.unmount())
        container.remove()
        unmount = null
    }
}

const element = (tag, attributes = {}) => {
    const created = document.createElement(tag)
    Object.entries(attributes).forEach(([name, value]) => created.setAttribute(name, value))
    if (created.hasAttribute('contenteditable')) {
        created.tabIndex = 0
    }
    return created
}

const focus = focused => {
    document.body.appendChild(focused)
    focused.focus()
    removeFocused = () => focused.remove()
}

const buttonOf = icon => container.querySelector(`[data-icon="${icon}"]`).closest('button')

const tooltipOf = icon => buttonOf(icon).closest('[data-tooltip]').getAttribute('data-tooltip')

const press = (key, modifiers) => {
    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...modifiers})
    act(() => {
        document.dispatchEvent(event)
    })
    return event
}
