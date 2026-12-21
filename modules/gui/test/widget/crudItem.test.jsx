import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {CrudItem} from '~/widget/crudItem'
import styles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {LegendItem} from '~/widget/legend/legendItem'
import {PortalContainer} from '~/widget/portal'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const TOOLTIP_DELAY_MS = 2000

let container, root, store, restoreStore

beforeEach(() => {
    vi.useFakeTimers()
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
    vi.useRealTimers()
})

describe('CrudItem title tooltip (opt-in)', () => {
    it('does not wrap the title in a tooltip by default', () => {
        mount({title: 'My label'})

        hover(titleElement())

        expect(container.textContent).toContain('My label')
        expect(tooltip()).toBeNull()
    })

    it('shows the full title in a tooltip when titleTooltip is set, where titleTooltipPlacement says', () => {
        mount({title: 'My label', titleTooltip: 'The whole label', titleTooltipPlacement: 'top'})

        hover(titleElement())

        expect(tooltip().textContent).toBe('The whole label')
        expect(tooltip().className).toContain('rc-tooltip-placement-top')
    })

    it('suppresses the title tooltip when titleTooltipDisabled is true', () => {
        mount({title: 'My label', titleTooltip: 'The whole label', titleTooltipDisabled: true})

        hover(titleElement())

        expect(tooltip()).toBeNull()
    })
})

describe('CrudItem remove confirmation', () => {
    it('asks for confirmation with the label it is given, before removing', () => {
        const onRemove = vi.fn()
        mount({title: 'Image bands', removeConfirmationLabel: 'Remove all', onRemove})

        press(actionButton('trash'))

        expect(onRemove).not.toHaveBeenCalled()
        act(() => buttonLabelled('Remove all').click())
        expect(onRemove).toHaveBeenCalled()
    })
})

describe('CrudItem copy action', () => {
    it('offers the value between edit and remove', () => {
        mount({title: 'Instance', copyValue: 'alice+humble-robin@ssh.sepal.io', onEdit: vi.fn(), onRemove: vi.fn()})

        expect(actionIcons()).toEqual(['pen-to-square', 'copy', 'trash'])
    })

    it('stays in place, disabled, when there is nothing to copy', () => {
        mount({title: 'Instance', copyValue: null, copyDisabled: true})

        expect(actionIcons()).toEqual(['copy'])
        expect(actionButton('copy').hasAttribute('disabled')).toBe(true)
    })

    it('offers no copy action by default', () => {
        mount({title: 'Instance', onEdit: vi.fn(), onRemove: vi.fn()})

        expect(actionIcons()).toEqual(['pen-to-square', 'trash'])
    })
})

describe('CrudItem timestamp', () => {
    it('shows the time relative to now, with the full timestamp in a tooltip', () => {
        mount({title: 'My label', timestamp: '2026-08-17T07:17:29.000Z'})
        const timestamp = container.querySelector('[class*="timestamp"]')

        hover(timestamp.firstElementChild)

        expect(timestamp.textContent).toMatch(/ ago$/)
        expect(tooltip().textContent).toMatch(/^2026-08-1[67] \d{2}:\d{2}:29$/)
    })

    it('shows no timestamp when there is none', () => {
        mount({title: 'My label'})

        expect(container.querySelector('[class*="timestamp"]')).toBeNull()
    })
})

describe('CrudItem error mark', () => {
    const FOLLOWS = Node.DOCUMENT_POSITION_FOLLOWING

    it.each([undefined, false, true])('reserves a legend selection mark only when selection is specified: %s', selected => {
        mount({
            content: <LegendItem color='#228833' label='Forest' value={1} selected={selected} onClick={vi.fn()}/>,
            error: 'Reads a removed input'
        })

        expect(!!container.querySelector('[data-icon="check"]')).toBe(selected !== undefined)
    })

    it.each([false, true])('marks custom content after it and before the actions, explained by its label: remove action %s', withAction => {
        mount({
            content: <span data-content>Forest</span>,
            onRemove: withAction ? vi.fn() : undefined,
            error: 'Reads a removed input'
        })
        const [content, mark] = [container.querySelector('[data-content]'), errorMark()]

        expect(content.compareDocumentPosition(mark) & FOLLOWS).toBeTruthy()
        expect(mark.getAttribute('type')).toBe('button')
        expect(mark.getAttribute('aria-label')).toBe('Reads a removed input')
        expect(container.querySelector(`.${styles.content}`).contains(mark)).toBe(true)
        if (withAction) {
            expect(mark.compareDocumentPosition(actionButton('trash')) & FOLLOWS).toBeTruthy()
        } else {
            expect(actionButton('trash')).toBeNull()
        }
    })

    it('marks a title after it', () => {
        mount({title: 'Image bands', error: 'Band missing'})

        expect(titleElement().compareDocumentPosition(errorMark()) & FOLLOWS).toBeTruthy()
    })
})

describe('CrudItem descriptions', () => {
    it.each([true, false])('uses single-line text when singleLine is %s', singleLine => {
        mount({title: 'Optical mosaic', description: 'nairobi_mosaic', singleLine})

        expect(Boolean(container.querySelector(`.${styles.nowrap}`))).toBe(singleLine)
    })

    it.each([300, 120])('shows the full description when its width %s exceeds the visible area', scrollWidth => {
        const description = 'Kenya/2024/nairobi_mosaic'
        mount({description, descriptionTooltip: description, singleLine: true})
        const text = container.querySelector(`.${styles.description}`)
        Object.defineProperties(text, {
            scrollWidth: {value: scrollWidth},
            clientWidth: {value: 120}
        })

        hover(text)

        expect(text.classList.contains(styles.tooltipped)).toBe(true)
        const popup = tooltip()
        if (scrollWidth > 120) {
            expect(popup?.textContent).toBe(description)
            expect(popup?.className).toContain('rc-tooltip-placement-bottom')
        } else {
            expect(popup?.style.visibility ?? 'hidden').toBe('hidden')
        }
    })
})

const mount = props =>
    act(() => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <CrudItem {...props}/>
            </EventShield>
        </Provider>
    ))

const hover = element => {
    act(() => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
}

// A button that can be held is clicked by a press and release over it, as it tells one from the other.
const press = element =>
    ['mouseenter', 'mousedown', 'mouseup'].forEach(type =>
        act(() => element.dispatchEvent(new MouseEvent(type, {bubbles: true})))
    )

const buttonLabelled = label =>
    [...document.querySelectorAll('button')].find(({textContent}) => textContent === label)

const tooltip = () => document.querySelector('.rc-tooltip')

const titleElement = () => container.querySelector(`.${styles.title}`)

const errorMark = () => container.querySelector('[data-feedback="error"]')

const actionIcons = () =>
    [...container.querySelectorAll('.' + styles.inline + ' svg')].map(({dataset}) => dataset.icon)

const actionButton = icon =>
    container.querySelector(`.${styles.inline} [data-icon="${icon}"]`)?.closest('button') ?? null
