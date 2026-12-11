import {afterAll, vi} from 'vitest'

import * as translation from '~/translate'

// Some recipe definitions format labels when imported. Install before loading them and restore at file teardown.
export const stubMessages = format => {
    const messages = vi.spyOn(translation, 'msg').mockImplementation(format)
    afterAll(() => messages.mockRestore())
}
