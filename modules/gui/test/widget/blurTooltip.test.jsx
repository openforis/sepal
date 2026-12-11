import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {BlurDetector} from '~/widget/blurDetector'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer} from '~/widget/portal'
import {Tooltip} from '~/widget/tooltip'

import {useLayoutBoxes} from './layout.test.fixtures'

// A tooltip belongs to the panel that owns its trigger, but its popup is rendered into the global portal - far
// outside that panel's BlurDetector subtree. `isOverElement` is pure containment, so every event inside the popup
// reads as "outside the panel": clicking a link in an asset-folder tooltip closes the panel under it, and moving
// the pointer into a tooltip starts the panel's delayed close.
//
// The popup has to count as inside the panel that owns it, and only that panel. RcTooltip hands its popup root to
// `onPopupAlign` before it can be clicked, which is where the registration happens. The tooltip, its popup portal and
// the detector are real, and hovering the trigger shows the popup; the clock is the test's, and elements are given a
// size so that popups align.

const SKIP_INITIAL_EVENTS_MS = 100
const AUTO_BLUR_TIMEOUT_MS = 50
const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000

globalThis.IS_REACT_ACT_ENVIRONMENT = true

useLayoutBoxes()

let releaseStore

beforeEach(() => {
    vi.useFakeTimers()
    releaseStore = initStore(createStore((state = {dimensions: {width: 1024, height: 768}}) => state))
})

afterEach(() => {
    unmountAll()
    releaseStore()
    vi.useRealTimers()
    document.body.innerHTML = ''
})

describe('a tooltip popup owned by a blur detector', () => {
    it('does not blur the owner when it is clicked', async () => {
        const onBlur = vi.fn()
        const {trigger} = panel({onBlur})
        const popup = await showPopup(trigger)
        await elapse(SKIP_INITIAL_EVENTS_MS + 20)

        dispatchMouseDown(popup)

        expect(onBlur).not.toHaveBeenCalled()
    })

    it('does not start the owner delayed close when the pointer moves into it', async () => {
        const onBlur = vi.fn()
        const {trigger} = panel({onBlur})
        const popup = await showPopup(trigger)
        await elapse(SKIP_INITIAL_EVENTS_MS + 20)

        dispatchMouseMove(trigger)
        await elapse(30) // over$ is throttled at 16ms; a synchronous second move would be dropped
        dispatchMouseMove(popup)
        await elapse(AUTO_BLUR_TIMEOUT_MS + 40)

        expect(onBlur).not.toHaveBeenCalled()
    })
})

describe('ownership scoping', () => {
    it('does not adopt a tooltip belonging to something else', async () => {
        const onBlur = vi.fn()
        panel({onBlur})
        const [elsewhere] = render(
            <EventShield>
                <Tooltip msg='Elsewhere'>
                    <button>other trigger</button>
                </Tooltip>
            </EventShield>
        ).querySelectorAll('button')
        const foreignPopup = await showPopup(elsewhere)
        await elapse(SKIP_INITIAL_EVENTS_MS + 20)

        dispatchMouseDown(foreignPopup)

        expect(onBlur).toHaveBeenCalled()
    })
})

describe('the registration lifetime', () => {
    it('ends when the tooltip hides', async () => {
        const onBlur = vi.fn()
        const {trigger} = panel({onBlur})
        const popup = await showPopup(trigger)
        await elapse(SKIP_INITIAL_EVENTS_MS + 20)

        await hidePopup(trigger)
        dispatchMouseDown(inPage(popup))

        expect(onBlur).toHaveBeenCalled()
    })

    it('ends when the tooltip unmounts', async () => {
        const onBlur = vi.fn()
        const {trigger} = panel({onBlur})
        const popup = await showPopup(trigger)
        await elapse(SKIP_INITIAL_EVENTS_MS + 20)

        act(() => mounted[0].root.render(
            <EventShield>
                <PortalContainer/>
                <BlurDetector onBlur={onBlur} autoBlurTimeout={AUTO_BLUR_TIMEOUT_MS}>
                    <button>trigger</button>
                </BlurDetector>
            </EventShield>
        ))
        dispatchMouseDown(inPage(popup))

        expect(onBlur).toHaveBeenCalled()
    })
})

describe('caller-supplied tooltip callbacks', () => {
    it('still run', async () => {
        const onPopupAlign = vi.fn()
        const afterVisibleChange = vi.fn()
        const {trigger} = panel({onBlur: () => {}, tooltip: {onPopupAlign, afterVisibleChange}})

        const popup = await showPopup(trigger)
        await hidePopup(trigger)

        expect(onPopupAlign).toHaveBeenCalledWith(popup, expect.anything())
        expect(afterVisibleChange).toHaveBeenCalledWith(false)
    })
})

const mounted = []

const render = element => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(element))
    mounted.push({root, container})
    return container
}

const unmountAll = () => {
    while (mounted.length) {
        const {root, container} = mounted.pop()
        act(() => root.unmount())
        container.remove()
    }
}

const elapse = ms => act(() => vi.advanceTimersByTimeAsync(ms))

const dispatchMouseDown = target =>
    act(() => {
        target.dispatchEvent(new window.MouseEvent('mousedown', {bubbles: true, cancelable: true}))
    })

const dispatchMouseMove = target =>
    act(() => {
        target.dispatchEvent(new window.MouseEvent('mousemove', {bubbles: true}))
    })

// The portal drops a popup from the page once it is hidden or its tooltip is gone; put it back, so that only the
// detector's registration of it decides whether a click on it counts as inside.
const inPage = popup => {
    document.body.appendChild(popup)
    return popup
}

// Hovered for as long as it takes to show: the popup the tooltip renders into the portal, once aligned.
const showPopup = async trigger => {
    act(() => trigger.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
    await elapse(TOOLTIP_DELAY_MS)
    return document.querySelector('.rc-tooltip:not(.rc-tooltip-hidden)')
}

const hidePopup = async trigger => {
    act(() => trigger.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
    await elapse(TOOLTIP_CLOSE_MS)
}

const panel = ({onBlur, tooltip = {}, children}) => {
    const container = render(
        <EventShield>
            <PortalContainer/>
            <BlurDetector onBlur={onBlur} autoBlurTimeout={AUTO_BLUR_TIMEOUT_MS}>
                <Tooltip msg='Some hint' {...tooltip}>
                    <button>trigger</button>
                </Tooltip>
                {children}
            </BlurDetector>
        </EventShield>
    )
    return {container, trigger: container.querySelector('button')}
}
