import {act} from 'react'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import {FloatingBox} from '~/widget/floatingBox'
import {Keybinding} from '~/widget/keybinding'
import {Panel} from '~/widget/panel/panel'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// An application's modal panel, such as User details, over what the application shows: a shortcut and a popup.
// guiRoot holds the application's dialogs as the application does.

stubMessages(key => key)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let gui, pressed

beforeEach(() => {
    pressed = []
    gui = guiRoot({})
})

afterEach(() => gui.dispose())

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

const press = key => {
    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true})
    act(() => document.dispatchEvent(event))
    return event
}

// The box a popup hides as a whole when it may not interact (floatingBox.jsx).
const popupWrapper = () => document.querySelector('[data-popup]').closest('[class*="_box_"]')
