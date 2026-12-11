import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {copyToClipboard} from '~/clipboard'
import {published$} from '~/widget/notificationPublisher'
import {Notifications} from '~/widget/notifications'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// Copying is acknowledged where the user clicked, not by a global notification, so the helper reports the outcome
// to its caller instead of publishing it. Failure stays global - a clipboard write that is refused leaves nothing
// on screen to notice - and must resolve rather than reject, so no caller has to catch it. What is published is
// observed where every notification passes, whichever view shows it.

stubMessages(key => key)

const writeText = vi.fn()

let published, subscription, clipboardDescriptor

beforeEach(() => {
    vi.stubGlobal('gtag', () => {})
    writeText.mockReset()
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    Object.defineProperty(navigator, 'clipboard', {value: {writeText}, configurable: true})
    published = []
    subscription = published$.subscribe(notification => published.push(notification))
})

afterEach(() => {
    subscription.unsubscribe()
    vi.unstubAllGlobals()
    if (clipboardDescriptor) {
        Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
    } else {
        delete navigator.clipboard
    }
})

describe('copying a value to the clipboard', () => {
    it('writes the value and reports success without publishing anything', async () => {
        writeText.mockResolvedValue(undefined)

        await expect(copyToClipboard('some-value')).resolves.toBe(true)

        expect(writeText).toHaveBeenCalledWith('some-value')
        expect(published).toEqual([])
    })

    it('reports failure rather than rejecting, and publishes the global error', async () => {
        writeText.mockRejectedValue(new Error('denied'))

        await expect(copyToClipboard('some-value')).resolves.toBe(false)

        expect(published).toEqual([expect.objectContaining({level: 'error', message: 'clipboard.copy.failure'})])
    })

    it('lets a caller override the failure message', async () => {
        writeText.mockRejectedValue(new Error('denied'))

        await copyToClipboard('some-value', {failureMessage: 'custom failure'})

        expect(published).toEqual([expect.objectContaining({level: 'error', message: 'custom failure'})])
    })

    it('publishes a failure on the stream the Notifications API publishes on', async () => {
        writeText.mockRejectedValue(new Error('denied'))

        await copyToClipboard('some-value')
        Notifications.error({message: 'published elsewhere'})

        expect(published.map(({message}) => message)).toEqual(['clipboard.copy.failure', 'published elsewhere'])
    })
})
