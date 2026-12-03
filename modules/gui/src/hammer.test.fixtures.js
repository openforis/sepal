import Hammer from 'hammerjs'
import {vi} from 'vitest'

// Watch the managers that receive listeners, then drive their real gesture dispatch.
// Restore the spies with vi.restoreAllMocks() after unmounting.
export const watchHammer = () => {
    const {on} = Hammer.Manager.prototype
    const destroy = vi.spyOn(Hammer.Manager.prototype, 'destroy')
    const seen = new Set()
    const watched = []
    vi.spyOn(Hammer.Manager.prototype, 'on').mockImplementation(function (events, handler) {
        if (!seen.has(this)) {
            seen.add(this)
            const manager = this
            watched.push({
                get element() {
                    return manager.element
                },
                get destroyed() {
                    return destroy.mock.contexts.includes(manager)
                },
                emit(type, event) {
                    manager.emit(type, {srcEvent: new Event(type), ...event})
                }
            })
        }
        return on.call(this, events, handler)
    })
    return watched
}
