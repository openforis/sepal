import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {parseCsv$} from '~/csv'

let worker

beforeEach(() => {
    worker = {postMessage: vi.fn(), terminate: vi.fn()}
    vi.stubGlobal('Worker', class {
        constructor() {
            return worker
        }
    })
})

afterEach(() => vi.unstubAllGlobals())

describe('parseCsv$', () => {
    it('returns all rows in order once the worker finishes', () => {
        const input = new File(['class\n1\n2\n'], 'classes.csv')
        const columns = ['class']
        const rows = [{class: 1}, {class: 2}]
        const next = vi.fn()
        const complete = vi.fn()
        parseCsv$(input).subscribe({next, complete})

        expect(worker.postMessage).toHaveBeenCalledWith(input)
        worker.onmessage({data: {type: 'chunk', rows: [rows[0]], columns}})
        worker.onmessage({data: {type: 'chunk', rows: [rows[1]], columns}})
        expect(next).not.toHaveBeenCalled()
        worker.onmessage({data: {type: 'complete'}})

        expect(next).toHaveBeenCalledExactlyOnceWith({rows, columns})
        expect(complete).toHaveBeenCalledOnce()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('propagates read failures and releases the worker', () => {
        const error = vi.fn()
        parseCsv$(new File([], 'unreadable.csv')).subscribe({error})

        worker.onmessage({data: {type: 'error', message: 'File unreadable'}})

        expect(error).toHaveBeenCalledExactlyOnceWith(new Error('File unreadable'))
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('stops parsing when the consumer unsubscribes', () => {
        const next = vi.fn()
        const subscription = parseCsv$('class\n1\n').subscribe(next)

        subscription.unsubscribe()
        worker.onmessage({data: {type: 'complete'}})

        expect(worker.terminate).toHaveBeenCalledOnce()
        expect(next).not.toHaveBeenCalled()
    })
})
