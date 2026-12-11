import {afterEach, beforeEach, vi} from 'vitest'

// Happy DOM lays nothing out: every element measures zero, and a popup positioned against a trigger that is not visible is
// never aligned (rc-trigger skips it), so popups never report their alignment. A fixed box for every element lets them.
export const useLayoutBoxes = () => {
    let measure
    beforeEach(() => {
        measure = vi.spyOn(Element.prototype, 'getBoundingClientRect')
            .mockReturnValue({x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20})
    })
    afterEach(() => measure.mockRestore())
}
