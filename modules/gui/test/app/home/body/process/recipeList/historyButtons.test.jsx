import {act, isValidElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {of} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {HistoryButtons} from '~/app/home/body/process/recipeList/historyButtons'
import {historyEntries} from '~/app/home/body/process/recipeList/historyEntries'
import {setHistoryEntries} from '~/app/home/body/process/recipeList/listHistory'
import * as tooltip from '~/widget/tooltip'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {stubPanelFunctions} from '../recipeSession/panelDependencies.test.fixtures'

const world = {history: undefined, undo: vi.fn(() => of(null)), redo: vi.fn(() => of(null))}

stubMessages((key, values) => values?.action ? `${key}|${values.action}` : key)

const textOf = msg => isValidElement(msg)
    ? new DOMParser().parseFromString(renderToStaticMarkup(msg), 'text/html').body.textContent
    : msg
stubPanelFunctions(tooltip, {
    Tooltip: ({msg, children}) => <span data-tooltip={textOf(msg)}>{children}</span>
})

let container
let unmount
let removeFocused

beforeEach(() => {
    world.history = {undo: [{label: 'move'}], redo: [{label: 'create folder'}], running: false}
    world.undo.mockClear()
    world.redo.mockClear()
    setHistoryEntries({...historyEntries, test: {undo: world.undo, redo: world.redo}})
})

afterEach(() => {
    unmount?.()
    unmount = null
    setHistoryEntries(historyEntries)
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
        world.history = undefined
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
    const history = world.history && {...world.history}
    for (const stack of ['undo', 'redo']) {
        if (history) {
            history[stack] = history[stack].map((entry, index) => ({...entry, kind: 'test', historyId: `${stack}-${index}`}))
        }
    }
    const root = guiRoot({process: {listHistory: history}})
    container = root.container
    root.render(<HistoryButtons {...props}/>)
    unmount = root.dispose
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
