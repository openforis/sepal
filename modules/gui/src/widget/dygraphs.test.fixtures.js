import Dygraph from 'dygraphs'
import {afterEach, beforeEach, vi} from 'vitest'

// Dygraph draws on canvas, which Happy DOM does not provide. While a test runs, the library's own class stands in for
// itself: what the constructor, the option updates and the hover and zoom queries do is replaced on its prototype, so
// whichever file loaded a module that imports Dygraph first, that module draws into the recording. The stand-in
// acts in the chart's own element and nowhere else.
//
// useDygraphs() returns the charts built while a test runs, each with the element it was built in, the data it was
// built with, its options as they stand after every update, the options it was updated with and, per build, what
// `observe(element)` saw.
export const useDygraphs = ({observe} = {}) => {
    const charts = []
    let spies = []
    beforeEach(() => {
        charts.length = 0
        spies = [
            replace('__init__', function (element, data, options) {
                this.element = element
                this.data = data
                this.options = {...options, file: data}
                this.updates = []
                this.selection = -1
                this.observed = observe?.(element)
                // Zooming as the range selector does: the window is an option, and its callback is told.
                this.zoom = dateWindow => {
                    this.updateOptions({dateWindow})
                    this.options.zoomCallback?.(...dateWindow)
                }
                charts.push(this)
            }),
            replace('updateOptions', function (options) {
                this.updates.push(options)
                Object.assign(this.options, options)
            }),
            replace('getArea', () => ({x: 10, y: 10, w: 80, h: 60})),
            replace('setSelection', function (row) {
                this.selection = row
            }),
            replace('getSelection', function () {
                return this.selection
            }),
            replace('clearSelection', function () {
                this.selection = -1
            })
        ]
    })
    afterEach(() => spies.forEach(spy => spy.mockRestore()))
    return charts
}

const replace = (method, implementation) =>
    vi.spyOn(Dygraph.prototype, method).mockImplementation(implementation)
