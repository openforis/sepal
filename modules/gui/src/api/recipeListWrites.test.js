import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import folder from './folder'
import recipe from './recipe'

vi.mock('./ws.js', () => ({moduleWebSocket$: () => null}))

let requests

// A write that applied but lost its answer would be refused when sent again, so the user would be told of a
// change that never happened, and the write would never reach the undo stack.
describe('a recipe list write', () => {
    beforeEach(() => {
        requests = []
        vi.useFakeTimers()
        vi.stubGlobal('XMLHttpRequest', FakeXHR)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.useRealTimers()
    })

    it.each([
        ['folder create', () => folder.create$({id: 'f1', name: 'Kenya', parentId: null})],
        ['folder update', () => folder.update$('f1', {name: {from: 'Kenya', to: 'Kenia'}})],
        ['folder defaults save', () => folder.saveDefaults$('f1', {defaultAssetFolder: 'a', defaultWorkspaceFolder: 'w'})],
        ['recipe move', () => recipe.move$([{id: 'r1', folderId: null}], 'f1')],
        ['list items removal', () => recipe.removeItems$({folders: [{id: 'f1', name: 'Kenya', parentId: null}], recipes: ['r1']})],
        ['list items restore', () => recipe.restoreItems$({folders: ['f1'], recipes: ['r1']})]
    ])('is sent once as a %s, and fails when the server does', (_write, write$) => {
        const errors = []
        write$().subscribe({error: error => errors.push(error)})

        requests[0].respond(502)
        vi.advanceTimersByTime(10000)

        expect(requests).toHaveLength(1)
        expect(errors).toHaveLength(1)
    })
})

class FakeXHR {
    #listeners = {}

    constructor() {
        requests.push(this)
    }

    open() {}
    setRequestHeader() {}
    abort() {}
    send() {}

    addEventListener(type, listener) {
        this.#listeners[type] = listener
    }

    removeEventListener() {}

    respond(status) {
        this.status = status
        this.readyState = 4
        this.response = null
        this.#listeners.load({type: 'load'})
    }
}
