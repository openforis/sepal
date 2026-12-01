import {afterEach, beforeEach} from 'vitest'

const KEY = 'loginSession.previousUsername'

// Each test starts with no note of who was logged on, and the browser's own note is put back afterwards: other session
// storage is not this suite's to clear.
export const isolatePreviousUsername = () => {
    let saved
    beforeEach(() => {
        saved = window.sessionStorage.getItem(KEY)
        window.sessionStorage.removeItem(KEY)
    })
    afterEach(() => {
        saved === null
            ? window.sessionStorage.removeItem(KEY)
            : window.sessionStorage.setItem(KEY, saved)
    })
}
