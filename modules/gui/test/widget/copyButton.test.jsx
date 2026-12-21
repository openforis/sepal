import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import * as clipboard from '~/clipboard'
import {initStore} from '~/store'
import {CopyButton} from '~/widget/copyButton'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The local acknowledgement that replaced the global "copied to clipboard" notification. The clipboard write is
// controllable so the window between click and resolution can be inspected.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ACKNOWLEDGEMENT_MS = 1000

let root
let container
let store
let restoreStore
let copyToClipboard
let pending

const render = props => act(() => root.render(
    <Provider store={store}>
        <EventShield>
            <PortalContainer/>
            <CopyButton {...props}/>
        </EventShield>
    </Provider>
))

const click = () => act(() => container.querySelector('button').dispatchEvent(
    new window.MouseEvent('click', {bubbles: true})
))

const settle = (index, success) => act(() => {
    pending[index](success)
    return Promise.resolve()
})

const icon = () => container.querySelector('button svg').dataset.icon
const tooltipText = () => document.querySelector('.rc-tooltip')?.textContent
const advance = ms => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
    vi.useFakeTimers()
    pending = []
    copyToClipboard = vi.spyOn(clipboard, 'copyToClipboard')
        .mockImplementation(() => new Promise(resolve => pending.push(resolve)))
    store = createStore((state = {dimensions: {width: 1024, height: 768}}) => state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    restoreStore()
    copyToClipboard.mockRestore()
    vi.useRealTimers()
})

describe('acknowledging a successful copy', () => {
    it('shows a green check, then restores the caller icon', async () => {
        render({value: 'a-value', icon: 'copy', tooltip: 'copy this'})
        expect(icon()).toBe('copy')

        click()
        await settle(0, true)
        advance(0)

        expect([icon(), tooltipText()]).toEqual(['circle-check', 'clipboard.copy.success'])

        advance(ACKNOWLEDGEMENT_MS)

        expect([icon(), tooltipText()]).toEqual(['copy', undefined])
    })

    it('restarts the acknowledgement rather than letting the first timer end it', async () => {
        render({value: 'a-value', icon: 'copy'})

        click()
        await settle(0, true)
        advance(700)
        click()
        await settle(1, true)
        advance(700)

        expect(icon()).toBe('circle-check')

        advance(300)

        expect(icon()).toBe('copy')
    })
})

describe('when the acknowledgement no longer describes what is in hand', () => {
    it('clears immediately when the value changes', async () => {
        render({value: 'a-value', icon: 'copy'})
        click()
        await settle(0, true)
        expect(icon()).toBe('circle-check')

        render({value: 'another-value', icon: 'copy'})

        expect(icon()).toBe('copy')
        expect(vi.getTimerCount()).toBe(0)
    })

    // The write that is still in flight was for the old value; confirming it would confirm the wrong thing.
    it('ignores a write that resolves after the value changed', async () => {
        render({value: 'a-value', icon: 'copy'})
        click()

        render({value: 'another-value', icon: 'copy'})
        await settle(0, true)

        expect(icon()).toBe('copy')
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('before the write resolves', () => {
    it('shows nothing, leaving the caller tooltip props alone', () => {
        render({value: 'a-value', icon: 'copy', tooltip: 'copy this'})

        click()
        advance(0)

        expect([icon(), tooltipText()]).toEqual(['copy', undefined])
    })
})

describe('when the copy does not succeed', () => {
    it('leaves the caller icon and tooltip alone', async () => {
        render({value: 'a-value', icon: 'copy', tooltip: 'copy this'})

        click()
        await settle(0, false)

        advance(0)

        expect([icon(), tooltipText()]).toEqual(['copy', undefined])
        expect(vi.getTimerCount()).toBe(0)
    })
})

describe('a write that outlives the button', () => {
    it('schedules nothing after unmount', async () => {
        render({value: 'a-value', icon: 'copy'})
        click()

        act(() => root.unmount())
        await settle(0, true)

        expect(vi.getTimerCount()).toBe(0)
        root = createRoot(container)
    })
})

describe('a copy the caller writes itself', () => {
    it('is acknowledged once its write succeeds, the system clipboard left alone', async () => {
        const written = []
        render({icon: 'copy', write: () => written.push('draft') > 0})

        click()
        await act(() => Promise.resolve())

        expect(written).toEqual(['draft'])
        expect(icon()).toBe('circle-check')
        expect(copyToClipboard).not.toHaveBeenCalled()
    })

    it('is not acknowledged when its write does not succeed', async () => {
        render({icon: 'copy', write: () => false})

        click()
        await act(() => Promise.resolve())

        expect(icon()).toBe('copy')
    })
})

describe('copy controls', () => {
    // A control can legitimately render with nothing to copy - the footer's build number before it is known.
    it('renders disabled without a value, copying nothing', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

        try {
            render({icon: 'copy', disabled: true})

            expect(container.querySelector('button').disabled).toBe(true)
            expect(copyToClipboard).not.toHaveBeenCalled()
            expect(consoleError).not.toHaveBeenCalled()
        } finally {
            consoleError.mockRestore()
        }
    })

    it('passes a caller failure message through to the clipboard helper', () => {
        render({value: 'a-value', icon: 'copy', failureMessage: 'custom failure'})

        click()

        expect(copyToClipboard).toHaveBeenCalledWith('a-value', {failureMessage: 'custom failure'})
    })
})
