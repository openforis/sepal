import {act} from 'react'
import {vi} from 'vitest'

const TOOLTIP_DELAY_MS = 750
const TOOLTIP_CLOSE_MS = 1000

// What a form label says through the tooltip of one of its icons, read the way a user does: by hovering it. The caller owns
// the clock for the whole test (vi.useFakeTimers); this only advances it.
export const hoveredTooltipLines = icon => {
    if (!vi.isFakeTimers()) {
        throw new Error('hoveredTooltipLines advances the test clock: install vi.useFakeTimers() for the test')
    }
    act(() => icon.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))
    act(() => vi.advanceTimersByTime(TOOLTIP_DELAY_MS))
    const lines = [...document.querySelectorAll('.rc-tooltip:not(.rc-tooltip-hidden) .rc-tooltip-inner')]
        .flatMap(inner => inner.children.length
            ? [...inner.children].map(({textContent}) => textContent)
            : [inner.textContent]
        )
    act(() => icon.dispatchEvent(new MouseEvent('mouseout', {bubbles: true})))
    act(() => vi.advanceTimersByTime(TOOLTIP_CLOSE_MS))
    return lines
}
