import React, {act} from 'react'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {Button} from '~/widget/button'
import {FloatingBox} from '~/widget/floatingBox'
import {Keybinding} from '~/widget/keybinding'
import {Panel} from '~/widget/panel/panel'
import {Tooltip} from '~/widget/tooltip'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// An application's modal panel, such as User details, over what the application shows: a shortcut, a popup, a
// button with a tooltip, and a tooltip its owner keeps open, as a list row's cut text does.
// guiRoot holds the application's dialogs as the application does.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let gui, pressed

beforeEach(() => {
    pressed = []
    gui = guiRoot({})
})

afterEach(() => {
    gui.dispose()
    vi.useRealTimers()
})

describe('an application dialog', () => {
    it('turns off the shortcuts behind it until it closes', () => {
        show({dialog: true})

        const covered = press('Delete')

        expect(pressed).toEqual([])
        expect(covered.defaultPrevented).toBe(false)

        show({})
        press('Delete')

        expect(pressed).toEqual(['behind'])
    })

    it('keeps its own shortcuts', () => {
        show({dialog: true})

        press('F2')

        expect(pressed).toEqual(['dialog'])
    })

    it('is covered by a dialog it opens, until that dialog closes', () => {
        show({dialog: true})
        show({dialog: true, nested: true})

        press('F2')
        press('F3')

        expect(pressed).toEqual(['nested'])

        show({dialog: true})
        press('F2')

        expect(pressed).toEqual(['nested', 'dialog'])
    })

    it('leaves the focus on the button behind it that had it', () => {
        show({})
        const button = opener()
        act(() => button.focus())

        show({dialog: true})
        show({})

        expect(document.activeElement).toBe(button)
    })

    it('hides a tooltip open behind it', () => {
        vi.useFakeTimers()
        show({})
        act(() => hover(opener()))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))

        show({dialog: true})

        expect(tooltipShown('Opens a dialog')).toBe(false)
    })

    it('closes a tooltip behind it for good', () => {
        vi.useFakeTimers()
        show({})
        act(() => hover(ownedTooltipTarget()))
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))

        show({dialog: true})
        show({})

        expect(tooltipShown('Cut text')).toBe(false)
    })

    it('keeps closed a tooltip behind it that the pointer had begun to open', () => {
        vi.useFakeTimers()
        show({})
        act(() => hover(ownedTooltipTarget()))

        show({dialog: true})
        act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
        show({})

        expect(tooltipShown('Cut text')).toBe(false)
    })

    it('hides a popup behind it until it closes', () => {
        show({popup: true})
        show({popup: true, dialog: true})

        expect(popupWrapper().style.display).toBe('none')

        show({popup: true})

        expect(popupWrapper().style.display).toBe('')
    })
})

const show = opened => gui.render(<Application opened={opened}/>)

const Application = ({opened: {dialog, nested, popup}}) =>
    <>
        <Keybinding keymap={{Delete: () => pressed.push('behind')}}/>
        <Button label='Opener' tooltip='Opens a dialog'/>
        <OwnedTooltip/>
        {popup
            ? <FloatingBox element={document.body}><input data-popup/></FloatingBox>
            : null}
        {dialog
            ? <Panel placement='modal'>
                <Keybinding keymap={{F2: () => pressed.push('dialog')}}/>
                {nested
                    ? <Panel placement='modal'>
                        <Keybinding keymap={{F3: () => pressed.push('nested')}}/>
                    </Panel>
                    : null}
            </Panel>
            : null}
    </>

const TOOLTIP_DELAY_MS = 750

const OwnedTooltip = () => {
    const [visible, setVisible] = React.useState(false)
    return (
        <Tooltip msg='Cut text' delay={TOOLTIP_DELAY_MS} visible={visible} onVisibleChange={setVisible}>
            <span data-owned-tooltip>Text</span>
        </Tooltip>
    )
}

const press = key => {
    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})
    act(() => document.dispatchEvent(event))
    return event
}

const hover = element => element.dispatchEvent(new MouseEvent('mouseover', {bubbles: true}))

const opener = () => [...document.querySelectorAll('button')].find(({textContent}) => textContent === 'Opener')

const ownedTooltipTarget = () => document.querySelector('[data-owned-tooltip]')

const tooltipShown = msg =>
    [...document.querySelectorAll('.rc-tooltip')].some(popup =>
        popup.textContent === msg && !popup.classList.contains('rc-tooltip-hidden'))

// The box a popup hides as a whole when it may not interact (floatingBox.jsx).
const popupWrapper = () => document.querySelector('[data-popup]').closest('[class*="_box_"]')
