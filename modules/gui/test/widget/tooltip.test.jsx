import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import {initStore} from '~/store'
import {PortalContainer} from '~/widget/portal'
import {Tooltip} from '~/widget/tooltip'

// What opens a tooltip, on a screen narrow enough to be taken for a touch screen and on a wide one. The
// real tooltip renders into the global portal.

const TOUCH_SCREEN = {width: 400, height: 800}
const WIDE_SCREEN = {width: 1024, height: 768}

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
})

describe('a tooltip on a touch screen', () => {
    it('opens on a tap when it names no trigger', async () => {
        await mount(TOUCH_SCREEN, <Tooltip msg='Explanation'><span>Target</span></Tooltip>)

        await act(async () => target().click())

        expect(document.body.textContent).toContain('Explanation')
    })

    it('stays closed on a tap when its target acts on taps', async () => {
        await mount(TOUCH_SCREEN, <Tooltip msg='Explanation' clickTrigger={false}><span>Target</span></Tooltip>)

        await act(async () => target().click())

        expect(document.body.textContent).not.toContain('Explanation')
    })
})

describe('a tooltip on a wide screen', () => {
    it('does not open on a click when it names no trigger', async () => {
        await mount(WIDE_SCREEN, <Tooltip msg='Explanation'><span>Target</span></Tooltip>)

        await act(async () => target().click())

        expect(document.body.textContent).not.toContain('Explanation')
    })

    it('lets the pointer through to what it covers when hovered, if asked to', async () => {
        await mount(WIDE_SCREEN, <Tooltip msg='Explanation' delay={0} pointerPassThrough><span>Target</span></Tooltip>)

        await act(async () => hover(target()))

        expect(popup().style.pointerEvents).toBe('none')
    })
})

describe('a tooltip that lets the pointer through when hovered', () => {
    it('takes the pointer when tapped open, to be scrolled', async () => {
        await mount(TOUCH_SCREEN, <Tooltip msg='Explanation' pointerPassThrough><span>Target</span></Tooltip>)

        await act(async () => target().click())

        expect(popup().style.pointerEvents).toBe('')
    })
})

describe('the width of a tooltip', () => {
    it('is lifted when the full width is allowed', async () => {
        await mount(TOUCH_SCREEN, <Tooltip msg='Explanation' allowFullWidth><span>Target</span></Tooltip>)

        await act(async () => target().click())

        expect(body().style.maxWidth).toBe('none')
    })
})

const mount = async (dimensions, tooltip) => {
    const store = createStore((state = {dimensions}, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <PortalContainer/>
            {tooltip}
        </Provider>
    ))
}

const hover = element => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))
const popup = () => document.querySelector('.rc-tooltip')
const body = () => document.querySelector('.rc-tooltip-inner')
const target = () => [...container.querySelectorAll('span')].find(({textContent}) => textContent === 'Target')
