import _ from 'lodash'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import lookStyles from '~/style/look.module.css'
import {BlurDetector} from '~/widget/blurDetector'
import {CrudItem} from '~/widget/crudItem'
import crudItemStyles from '~/widget/crudItem.module.css'
import {EventShield} from '~/widget/eventShield'
import {FastList} from '~/widget/fastList'
import styles from '~/widget/fastList.module.css'
import {Keybinding} from '~/widget/keybinding'
import {ListItem} from '~/widget/listItem'
import scrollableStyles from '~/widget/scrollable.module.css'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const ITEM_HEIGHT = 20

// The viewport has no layout: it is as tall as the test says, and scrolls as the browser does, telling of it.
const viewport = {clientHeight: 100, scrollTop: 0}

describe('FastList hover', () => {
    let container, root

    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
            const index = this.getAttribute('data-fast-list-index')
            return index === null
                ? {top: 0, height: this.querySelectorAll('[data-item]').length * ITEM_HEIGHT}
                : {top: Number(index) * ITEM_HEIGHT, bottom: (Number(index) + 1) * ITEM_HEIGHT}
        })
        viewport.scrollTop = 0
        vi.stubGlobal('MutationObserver', class {
            observe() {}

            disconnect() {}
        })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
        vi.useRealTimers()
    })

    it('leaves hovering to the mouse before any key is pressed', () => {
        renderList()

        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('an arrow key hovers an item and cancels mouse hover on the others', () => {
        renderList()

        press('ArrowDown')
        press('ArrowDown')

        expect(hover()).toEqual({a: 'off', b: 'keyboard', c: 'off'})
    })

    it('ArrowUp stops at the first item', () => {
        renderList()
        press('ArrowDown')

        press('ArrowUp')

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('ArrowUp on the first item leaves the list, telling onUpFromTop', () => {
        const onUpFromTop = vi.fn()
        renderList({onUpFromTop})
        press('ArrowDown')

        press('ArrowUp')

        expect(onUpFromTop).toHaveBeenCalled()
        expect(hover()).toEqual({a: 'off', b: 'off', c: 'off'})
    })

    it('hands hovering back to the mouse when it moves after the keyboard left the list', () => {
        renderList({onUpFromTop: () => {}})
        press('ArrowDown')
        press('ArrowUp')

        moveMouse(mouseShield())

        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('ArrowDown after the keyboard left the list starts from the first item, not one under a resting mouse', () => {
        renderList({onUpFromTop: () => {}})
        hoverWithMouse('b')
        press('ArrowDown')
        press('ArrowUp')
        press('ArrowUp')
        press('ArrowUp')

        press('ArrowDown')

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('ArrowUp on the first item stays in the list while a popup lies above it', () => {
        const onUpFromTop = vi.fn()
        renderList({onUpFromTop}, POPUP)
        press('ArrowDown')

        press('ArrowUp')

        expect(onUpFromTop).not.toHaveBeenCalled()
        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('ArrowUp with no item to start from leaves the list, telling onUpFromTop', () => {
        const onUpFromTop = vi.fn()
        renderList({onUpFromTop})

        press('ArrowUp')

        expect(onUpFromTop).toHaveBeenCalled()
        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('ArrowUp below the first item moves up, whether or not onUpFromTop is given', () => {
        const onUpFromTop = vi.fn()
        renderList({onUpFromTop})
        press('ArrowDown')
        press('ArrowDown')

        press('ArrowUp')

        expect(onUpFromTop).not.toHaveBeenCalled()
        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('Escape leaves keyboard hover alone and reaches other keybindings', () => {
        const onEscape = vi.fn()
        const otherRoot = createRoot(document.createElement('div'))
        act(() => otherRoot.render(<Keybinding keymap={{Escape: onEscape}}/>))
        try {
            renderList()
            press('ArrowDown')

            press('Escape')

            expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
            expect(onEscape).toHaveBeenCalled()
        } finally {
            act(() => otherRoot.unmount())
        }
    })

    it('a change of items hands hovering back to the mouse', () => {
        renderList()
        press('ArrowDown')

        renderList({items: [{id: 'a'}, {id: 'b'}]})

        expect(hover()).toEqual({a: 'mouse', b: 'mouse'})
    })

    it('the keyboard pointer starts on the item startKeyboardAt accepts when the items change', () => {
        renderList()

        renderList({items: [{id: 'x'}, {id: 'y'}, {id: 'z'}], startKeyboardAt: ({id}) => id === 'y'})

        expect(hover()).toEqual({x: 'off', y: 'keyboard', z: 'off'})
    })

    it('the keyboard pointer starts on the item startKeyboardAt accepts when a list of one item gets more', () => {
        renderList({items: [{id: 'a'}]})

        renderList({items: [{id: 'x'}, {id: 'y'}, {id: 'z'}], startKeyboardAt: ({id}) => id === 'y'})

        expect(hover()).toEqual({x: 'off', y: 'keyboard', z: 'off'})
    })

    it('the keyboard pointer starts on the item startKeyboardAt accepts when an empty list gets items', () => {
        renderList({items: []})

        renderList({items: [{id: 'x'}, {id: 'y'}, {id: 'z'}], startKeyboardAt: ({id}) => id === 'y'})

        expect(hover()).toEqual({x: 'off', y: 'keyboard', z: 'off'})
    })

    it('a list that first shows with startKeyboardAt starts on that item', () => {
        renderList({startKeyboardAt: ({id}) => id === 'b'})

        expect(hover()).toEqual({a: 'off', b: 'keyboard', c: 'off'})
    })

    it('startKeyboardAt is used once', () => {
        const startKeyboardAt = ({id}) => id === 'b'
        renderList({startKeyboardAt})

        renderList({items: [{id: 'b'}, {id: 'c'}], startKeyboardAt})

        expect(hover()).toEqual({b: 'mouse', c: 'mouse'})
    })

    it('the start item is scrolled into view', () => {
        renderList()

        renderList({items: manyItems(), startKeyboardAt: ({id}) => id === 'item-50'})

        expect(viewport.scrollTop).toEqual(51 * ITEM_HEIGHT - viewport.clientHeight)
    })

    it('a start already in view leaves a scrolled list at its top', () => {
        renderList({items: manyItems()})
        scrollTo(30 * ITEM_HEIGHT)
        tellOfScrollingLater()

        renderList({items: otherItems(), startKeyboardAt: ({id}) => id === 'other-2'})

        expect(viewport.scrollTop).toEqual(0)
    })

    it('starts with no pointer when startKeyboardAt accepts no item', () => {
        renderList({startKeyboardAt: ({id}) => id === 'gone'})

        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('an update of the same items keeps keyboard hover and scroll position', () => {
        const onEnter = vi.fn()
        const items = manyItems()
        renderList({items, onEnter})
        press('End')
        const scrollTop = viewport.scrollTop
        const updatedItems = items.map(item => ({...item, progress: 50}))

        renderList({items: updatedItems, onEnter})
        press('Enter')

        expect(viewport.scrollTop).toEqual(scrollTop)
        expect(onEnter).toHaveBeenCalledWith(updatedItems.at(-1))
    })

    it('reordered items reset keyboard hover and scroll position', () => {
        const items = manyItems()
        renderList({items})
        press('End')

        renderList({items: items.toReversed()})

        expect(mouseShield()).toBeNull()
        expect(viewport.scrollTop).toEqual(0)
    })

    it('moving the mouse over the list cancels keyboard hover', () => {
        renderList()
        press('ArrowDown')

        moveMouse(mouseShield())

        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('pressing a mouse button over the list cancels keyboard hover', () => {
        renderList()
        press('ArrowDown')

        act(() => mouseShield().dispatchEvent(new MouseEvent('mousedown', {bubbles: true})))

        expect(hover()).toEqual({a: 'mouse', b: 'mouse', c: 'mouse'})
    })

    it('moving the mouse outside the list keeps keyboard hover', () => {
        renderList()
        press('ArrowDown')

        moveMouse(document.body)

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('Enter selects the keyboard hovered item', () => {
        const onEnter = vi.fn()
        renderList({onEnter})
        press('ArrowDown')

        press('Enter')

        expect(onEnter).toHaveBeenCalledWith({id: 'a'})
    })

    it('Enter selects nothing once the mouse has cancelled keyboard hover', () => {
        const onEnter = vi.fn()
        renderList({onEnter})
        press('ArrowDown')
        moveMouse(mouseShield())

        press('Enter')

        expect(onEnter).not.toHaveBeenCalled()
    })

    it('ArrowRight hands the keyboard hovered item to onRight', () => {
        const onRight = vi.fn()
        renderList({onRight})
        press('ArrowDown')

        press('ArrowRight')

        expect(onRight).toHaveBeenCalledWith({id: 'a'})
    })

    it('Space hands the keyboard hovered item to onSpace', () => {
        const onSpace = vi.fn()
        renderList({onSpace})
        press('ArrowDown')

        press(' ')

        expect(onSpace).toHaveBeenCalledWith({id: 'a'})
    })

    // A focused Input keeps its spaces from the keybindings that came before it, as a search box drawn again after a
    // navigation does.
    it('Space reaches onSpace before a focused text field drawn after the list', () => {
        const onSpace = vi.fn()
        renderList({onSpace})
        renderList({onSpace}, <Keybinding keymap={{' ': null}}/>)
        press('ArrowDown')

        press(' ')

        expect(onSpace).toHaveBeenCalledWith({id: 'a'})
    })

    it('Space is left to the browser while no item has keyboard hover', () => {
        const onSpace = vi.fn()
        renderList({onSpace})

        const space = pressCancelable(' ')

        expect(onSpace).not.toHaveBeenCalled()
        expect(space.defaultPrevented).toBe(false)
    })

    // So a search box above the list still takes spaces.
    it('Space is left to the browser in a list without onSpace', () => {
        renderList()
        press('ArrowDown')

        const space = pressCancelable(' ')

        expect(space.defaultPrevented).toBe(false)
    })

    it('ArrowRight goes on to other keybindings while no item has keyboard hover', () => {
        const onRight = vi.fn()
        const otherRight = vi.fn()
        const otherRoot = createRoot(document.createElement('div'))
        act(() => otherRoot.render(<Keybinding keymap={{ArrowRight: otherRight}}/>))
        try {
            renderList({onRight})
            hoverWithMouse('b')

            press('ArrowRight')

            expect(onRight).not.toHaveBeenCalled()
            expect(otherRight).toHaveBeenCalled()
        } finally {
            act(() => otherRoot.unmount())
        }
    })

    it('an arrow key scrolls down just enough to show an item below the view', () => {
        renderList({items: manyItems(), overflow: 2})

        times(6, () => press('ArrowDown'))

        expect(viewport.scrollTop).toEqual(6 * ITEM_HEIGHT - viewport.clientHeight)
    })

    it('an arrow key scrolls up just enough to show an item above the view', () => {
        renderList({items: manyItems(), overflow: 2})
        times(11, () => press('ArrowDown'))
        const lastHovered = 10

        times(6, () => press('ArrowUp'))

        expect(viewport.scrollTop).toEqual((lastHovered - 6) * ITEM_HEIGHT)
    })

    it('an arrow key does not scroll when the item is already in view', () => {
        renderList({items: manyItems(), overflow: 2})

        times(5, () => press('ArrowDown'))

        expect(viewport.scrollTop).toEqual(0)
    })

    it('an arrow key brings back an item scrolled out of the rendered items', () => {
        renderList({items: manyItems(), overflow: 2})
        press('ArrowDown')
        scrollTo(80 * ITEM_HEIGHT)

        press('ArrowDown')

        expect(viewport.scrollTop).toEqual(ITEM_HEIGHT)
    })

    it('ArrowDown starts from the mouse hovered item', () => {
        renderList()
        hoverWithMouse('b')

        press('ArrowDown')

        expect(hover()).toEqual({a: 'off', b: 'off', c: 'keyboard'})
    })

    it('ArrowUp starts from the mouse hovered item', () => {
        renderList()
        hoverWithMouse('b')

        press('ArrowUp')

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('an arrow key no longer starts from an item the mouse has left', () => {
        renderList()
        hoverWithMouse('b')
        leaveWithMouse('b')

        press('ArrowDown')

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('PageDown moves a page down, keeping the item it left in view', () => {
        const onEnter = vi.fn()
        renderList({items: manyItems(), onEnter})
        press('ArrowDown')

        press('PageDown')
        press('PageDown')
        press('Enter')

        expect(onEnter).toHaveBeenCalledWith({id: 'item-8'})
        expect(viewport.scrollTop).toEqual(9 * ITEM_HEIGHT - viewport.clientHeight)
    })

    it('PageUp moves a page up, keeping the item it left in view', () => {
        const onEnter = vi.fn()
        renderList({items: manyItems(), onEnter})
        times(21, () => press('ArrowDown'))

        press('PageUp')
        press('PageUp')
        press('Enter')

        expect(onEnter).toHaveBeenCalledWith({id: 'item-12'})
        expect(viewport.scrollTop).toEqual(12 * ITEM_HEIGHT)
    })

    it('PageDown stops at the last item', () => {
        renderList()

        press('PageDown')
        press('PageDown')

        expect(hover()).toEqual({a: 'off', b: 'off', c: 'keyboard'})
    })

    it('PageUp stops at the first item', () => {
        renderList()
        press('ArrowDown')
        press('ArrowDown')

        press('PageUp')

        expect(hover()).toEqual({a: 'keyboard', b: 'off', c: 'off'})
    })

    it('PageDown starts from the mouse hovered item', () => {
        const onEnter = vi.fn()
        renderList({items: manyItems(), onEnter})
        hoverWithMouse('item-1')

        press('PageDown')
        press('Enter')

        expect(onEnter).toHaveBeenCalledWith({id: 'item-5'})
    })

    it('End moves to the last item and scrolls it into view', () => {
        const onEnter = vi.fn()
        const items = manyItems()
        renderList({items, onEnter})

        press('End')
        press('Enter')

        expect(onEnter).toHaveBeenCalledWith(items.at(-1))
        expect(viewport.scrollTop).toEqual(items.length * ITEM_HEIGHT - viewport.clientHeight)
    })

    it('Home moves to the first item and scrolls it into view', () => {
        const onEnter = vi.fn()
        const items = manyItems()
        renderList({items, onEnter})
        press('End')

        press('Home')
        press('Enter')

        expect(onEnter).toHaveBeenCalledWith(items[0])
        expect(viewport.scrollTop).toEqual(0)
    })

    const manyItems = () =>
        Array.from({length: 100}, (_, index) => ({id: `item-${index}`}))

    const otherItems = () =>
        Array.from({length: 100}, (_, index) => ({id: `other-${index}`}))

    const times = (count, action) =>
        Array.from({length: count}).forEach(action)

    // An overlay shown above the list, as an open popup is.
    const POPUP = <BlurDetector><div/></BlurDetector>

    const renderList = (props, beside = null) => {
        act(() => root.render(
            <EventShield>
                <FastList
                    items={[{id: 'a'}, {id: 'b'}, {id: 'c'}]}
                    itemKey={({id}) => id}
                    itemRenderer={({id}, hovered) => <div data-item><ListItem hovered={hovered} onClick={() => {}}>{id}</ListItem></div>}
                    {...props}
                />
                {beside}
            </EventShield>
        ))
        sizeViewport()
        scrollTo(viewport.scrollTop)
        act(() => vi.advanceTimersByTime(100))
    }

    const viewportElement = () => container.querySelector(`.${scrollableStyles.scrollable}`)

    const sizeViewport = () => {
        const element = viewportElement()
        Object.defineProperties(element, {
            clientHeight: {configurable: true, get: () => viewport.clientHeight},
            scrollHeight: {configurable: true, get: () => drawnHeight()},
            scrollTop: {
                configurable: true,
                get: () => viewport.scrollTop,
                set: top => {
                    viewport.scrollTop = scrollableTo(top)
                    element.dispatchEvent(new Event('scroll'))
                }
            }
        })
    }

    // As a browser does, a scroll stops at the end of what the list has drawn.
    const scrollableTo = top =>
        Math.max(0, Math.min(top, drawnHeight() - viewport.clientHeight))

    // A filler drawn before the rows are measured has the height NaN, which a browser draws as nothing.
    const drawnHeight = () => {
        const fillers = [...container.querySelectorAll(`.${styles.filler}`)]
            .map(filler => Number(filler.style.getPropertyValue('--height')) || 0)
        return _.sum(fillers) + container.querySelectorAll('[data-fast-list-index]').length * ITEM_HEIGHT
    }

    const scrollTo = top => {
        viewport.scrollTop = top
        act(() => viewportElement().dispatchEvent(new Event('scroll')))
    }

    // As a browser does: it tells of a scroll after the code that scrolled has gone on.
    const tellOfScrollingLater = () => {
        const element = viewportElement()
        Object.defineProperty(element, 'scrollTop', {
            configurable: true,
            get: () => viewport.scrollTop,
            set: top => {
                viewport.scrollTop = scrollableTo(top)
                setTimeout(() => element.dispatchEvent(new Event('scroll')))
            }
        })
    }

    const press = key =>
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))

    const pressCancelable = key => {
        const event = new KeyboardEvent('keydown', {key, cancelable: true})
        act(() => document.dispatchEvent(event))
        return event
    }

    const moveMouse = element =>
        act(() => element.dispatchEvent(new MouseEvent('mousemove', {bubbles: true})))

    const mouseShield = () =>
        container.querySelector(`.${styles.mouseShield}`)

    const itemElement = id =>
        [...container.querySelectorAll('[data-item]')].find(item => item.textContent === id)

    const hoverWithMouse = id =>
        act(() => itemElement(id).dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))

    const leaveWithMouse = id =>
        act(() => itemElement(id).dispatchEvent(new MouseEvent('mouseout', {bubbles: true, relatedTarget: document.body})))

    const hover = () =>
        Object.fromEntries(
            [...container.querySelectorAll('[data-item]')].map(item => [item.textContent, hoverOf(item)])
        )

    const hoverOf = item =>
        item.querySelector(`.${lookStyles.hoverForcedOn}`)
            ? 'keyboard'
            : mouseShield()
                ? 'off'
                : 'mouse'
})

describe('FastList rows of different heights', () => {
    let container, root, heights, viewport

    beforeEach(() => {
        vi.useFakeTimers()
        heights = {}
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function () {
            return boundsOf(this)
        })
        viewport = {clientHeight: 100, scrollTop: 0}
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
    })

    afterEach(() => {
        act(() => root.unmount())
        container.remove()
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('leaves the lines to the row, which may wrap them', () => {
        renderList({itemRenderer: ({id}) => <CrudItem title={id} description='A description'/>})

        expect(container.querySelector(`.${crudItemStyles.nowrap}`)).toBeNull()
    })

    it('draws only the rows near the view in a long list', () => {
        renderList({items: manyItems(1000)})

        expect(container.querySelectorAll('[data-item]').length).toBeLessThan(300)
    })

    it('an arrow key scrolls to a row where it is drawn, whatever the heights of the rows above it', () => {
        heights = {2: 3 * ITEM_HEIGHT, 3: 3 * ITEM_HEIGHT}
        renderList({items: manyItems(10)})

        times(4, () => press('ArrowDown'))

        const bottomOfFourthRow = ITEM_HEIGHT + ITEM_HEIGHT + 3 * ITEM_HEIGHT + 3 * ITEM_HEIGHT
        expect(viewport.scrollTop).toEqual(bottomOfFourthRow - viewport.clientHeight)
    })

    const manyItems = count =>
        Array.from({length: count}, (_, index) => ({id: `item-${index}`}))

    const times = (count, action) =>
        Array.from({length: count}).forEach(action)

    const renderList = props => {
        act(() => root.render(
            <EventShield>
                <FastList
                    items={[{id: 'a'}, {id: 'b'}, {id: 'c'}]}
                    itemKey={({id}) => id}
                    itemRenderer={({id}, hovered) => <div data-item><ListItem hovered={hovered} onClick={() => {}}>{id}</ListItem></div>}
                    {...props}
                />
            </EventShield>
        ))
        sizeViewport()
        scrollTo(viewport.scrollTop)
        act(() => vi.advanceTimersByTime(100))
    }

    const viewportElement = () => container.querySelector(`.${scrollableStyles.scrollable}`)

    const sizeViewport = () => {
        const element = viewportElement()
        Object.defineProperties(element, {
            clientHeight: {configurable: true, get: () => viewport.clientHeight},
            scrollHeight: {configurable: true, get: () => 100000},
            scrollTop: {
                configurable: true,
                get: () => viewport.scrollTop,
                set: top => {
                    viewport.scrollTop = top
                    element.dispatchEvent(new Event('scroll'))
                }
            }
        })
    }

    const scrollTo = top => {
        viewport.scrollTop = top
        act(() => viewportElement().dispatchEvent(new Event('scroll')))
    }

    const boundsOf = element => {
        const heightOf = row => heights[row.getAttribute('data-fast-list-index')] ?? ITEM_HEIGHT
        if (element.hasAttribute('data-fast-list-index')) {
            const rows = [...container.querySelectorAll('[data-fast-list-index]')]
            const top = rows.slice(0, rows.indexOf(element)).reduce((total, row) => total + heightOf(row), 0)
            return {top, bottom: top + heightOf(element), height: heightOf(element)}
        }
        const height = [...element.querySelectorAll('[data-fast-list-index]')]
            .reduce((total, row) => total + heightOf(row), 0)
        return {top: 0, bottom: height, height}
    }

    const press = key =>
        act(() => document.dispatchEvent(new KeyboardEvent('keydown', {key})))
})
