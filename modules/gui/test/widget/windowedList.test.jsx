import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {EventShield} from '~/widget/eventShield'
import {ScrollableWindowedList} from '~/widget/windowedList'

// A long list of options as the windowed list shows them: only some rendered at a time, every one still reached by
// the keyboard or as the one selected, and the heading of the group in view kept rendered. There is no layout here:
// rows are placed by estimated heights, and measured at the heights a test reports for them, as ResizeObserver would.

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container, root, observers

beforeEach(() => {
    viewport.scrollTop = 0
    viewport.clientWidth = 400
    observers = []
    vi.stubGlobal('ResizeObserver', class {
        targets = new Set()

        constructor(callback) {
            this.callback = callback
            observers.push(this)
        }

        observe(target) {
            this.targets.add(target)
        }

        unobserve(target) {
            this.targets.delete(target)
        }

        disconnect() {
            this.targets.clear()
        }
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
})

afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
})

describe('a windowed list of many options', () => {
    it('renders a few of them', async () => {
        await show({})

        expect(renderedOptions().length).toBeGreaterThan(0)
        expect(renderedOptions().length).toBeLessThanOrEqual(40)
    })

    it('reaches the last by End and selects it with Enter', async () => {
        const onSelect = vi.fn()
        await show({onSelect})

        await press('End')
        await press('Enter')

        expect(renderedOptions()).toContain(LAST.label)
        expect(onSelect).toHaveBeenCalledWith(LAST)
        expect(renderedOptions().length).toBeLessThanOrEqual(40)
    })

    it('renders the option selected, however far down it is', async () => {
        await show({selectedValue: DEEP.value})

        expect(renderedOptions()).toContain(DEEP.label)
    })

    it('keeps the heading of the group in view rendered after a jump', async () => {
        await show({})

        await press('End')

        expect(container.textContent).toContain('Assets')
    })
})

// Heights measured of what is rendered changing what was estimated keep in view what the view was brought to.
describe('a windowed list whose rows measure otherwise than estimated', () => {
    // The view starts most of the way into that row: a part of it no shorter estimate of its height would hold.
    it('keeps the row at the top of the view when narrowing makes rows taller', async () => {
        await show({})
        await measureRows(80)
        await scrollTo(60070)
        await measureRows(80)
        const top = topRow()

        await resizeTo(200)
        await measureRows(100)

        expect(topRow()).toBe(top)
    })

    it('keeps the row at the top of the view when widening makes rows shorter', async () => {
        await show({})
        await measureRows(100)
        await scrollTo(75090)
        await measureRows(100)
        const top = topRow()

        await resizeTo(600)
        await measureRows(40)

        expect(topRow()).toBe(top)
    })

    it('keeps the last option in view after End, though its rows are taller than estimated', async () => {
        await show({})
        await measureRows(40)

        await press('End')
        await measureRows(100)

        expect(bottomOf(OPTIONS.length - 1)).toBeLessThanOrEqual(viewport.scrollTop + viewport.clientHeight)
    })
})

const OPTIONS = [
    {group: true, key: 'assets', label: 'Assets'},
    ...Array.from({length: 2000}, (_, i) => ({key: `asset-${i}`, value: `asset-${i}`, label: `Asset ${i}`}))
]
const LAST = OPTIONS.at(-1)
const DEEP = OPTIONS[1500]

const show = async ({selectedValue, onSelect = () => {}}) => {
    await act(async () => root.render(
        <EventShield>
            <ScrollableWindowedList
                options={OPTIONS}
                selectedValue={selectedValue}
                autoHighlight
                keyboard
                onSelect={onSelect}
            />
        </EventShield>
    ))
    sizeViewport()
    await settle()
}

// What the scrollable does a tick after it changes: observing its content, reporting its size.
const settle = () => act(() => new Promise(resolve => setImmediate(resolve)))

// The viewport has no layout: it is as large as a test says, and reports it as the scrollable measures it.
const viewport = {scrollTop: 0, clientHeight: 400, clientWidth: 400, scrollHeight: 100000}

const sizeViewport = () => {
    const element = viewportElement()
    Object.defineProperties(element, {
        clientHeight: {configurable: true, get: () => viewport.clientHeight},
        clientWidth: {configurable: true, get: () => viewport.clientWidth},
        scrollHeight: {configurable: true, get: () => viewport.scrollHeight},
        scrollTop: {configurable: true, get: () => viewport.scrollTop, set: top => {
            viewport.scrollTop = top
        }}
    })
}

const viewportElement = () => container.querySelector('ul').parentElement

const press = key =>
    act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}))
    })

const notifyViewport = () =>
    act(async () => {
        viewportElement().dispatchEvent(new Event('scroll'))
    })

const renderedOptions = () => [...container.querySelectorAll('[data-hook="option"]')].map(({textContent}) => textContent)

const scrollTo = top => {
    viewport.scrollTop = top
    return notifyViewport()
}

const resizeTo = width => {
    viewport.clientWidth = width
    return notifyViewport()
}

// Rows now this high, the heading its own height: those rendered measured as ResizeObserver reports them.
const measureRows = height => {
    geometry.rowHeight = height
    return act(async () => rowObserver().callback(
        renderedRows().map(target => ({target, borderBoxSize: [{blockSize: rowHeight(target)}]}))
    ))
}

const geometry = {rowHeight: null}

const rowObserver = () =>
    observers.findLast(({targets}) => [...targets].some(({dataset}) => dataset.windowIndex !== undefined))

const HEADING_HEIGHT = 34

const renderedRows = () => [...container.querySelectorAll('li[data-window-index]')]

// The option at the top of the view: the first rendered beyond the rows rendered above it.
const topRow = () => {
    let offset = 0
    for (const row of container.querySelectorAll('ul > li')) {
        offset += rowHeight(row)
        if (offset > viewport.scrollTop) {
            return Number(row.dataset.windowIndex)
        }
    }
    return null
}

// Where an option's row ends, from the top of the list: spacers by their height, rows by what they measured.
const bottomOf = index => {
    let offset = 0
    for (const row of container.querySelectorAll('ul > li')) {
        offset += rowHeight(row)
        if (Number(row.dataset.windowIndex) === index) {
            return offset
        }
    }
    return null
}

// A spacer by its height, a row by how high rows are now.
const rowHeight = row => row.dataset.windowIndex === undefined
    ? Number(row.style.getPropertyValue('--height'))
    : Number(row.dataset.windowIndex) === 0 ? HEADING_HEIGHT : geometry.rowHeight
