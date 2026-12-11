import {throwError} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {Layer} from '~/app/home/map/layer/layer'
import {Notifications} from '~/widget/notifications'
import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => `<${key}>`)

class FailingLayer extends Layer {
    constructor(error) {
        super()
        this.failure = error
    }

    addToMap$ = () => throwError(() => this.failure)
    removeFromMap = () => undefined
}

// What the whole classification matrix produces is userError's contract; this only pins that a failing
// layer reports the safe wording rather than the raw error.
describe('Layer.add error reporting', () => {
    const failure = {status: 502, message: 'ajax error 502'}
    let notifyError
    let warn

    beforeEach(() => {
        notifyError = vi.spyOn(Notifications, 'error').mockImplementation(() => undefined)
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        new FailingLayer(failure).add()
    })

    afterEach(() => {
        notifyError.mockRestore()
        warn.mockRestore()
    })

    it('reports the safe detail under the layer message', () => {
        expect(notifyError).toHaveBeenCalledTimes(1)
        expect(notifyError).toHaveBeenCalledWith({
            message: '<map.layer.error>',
            error: '<notifications.error.connectionError>',
            group: true,
            timeout: 0
        })
    })

    // The log keeps the original for diagnosis; only the notification is sanitised.
    it('logs the original error unchanged', () => {
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0].slice(3)).toEqual(['Cannot add layer', failure])
    })
})
