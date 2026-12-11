import {Subject} from 'rxjs'
import {describe, expect, it, vi} from 'vitest'

import {coalescedReload} from '~/app/home/body/process/coalescedReload'

describe('coalescedReload', () => {
    it('runs one reload at a time and queues at most one more', () => {
        const loads = []
        const request = coalescedReload(() => {
            const load = new Subject()
            loads.push(load)
            return load
        })

        request()
        request()
        request()
        expect(loads).toHaveLength(1)

        loads[0].complete()
        expect(loads).toHaveLength(2)

        loads[1].complete()
        expect(loads).toHaveLength(2)

        request()
        expect(loads).toHaveLength(3)
    })

    it('reports a reload that failed and goes on with the queued one', () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const loads = []
        const request = coalescedReload(() => {
            const load = new Subject()
            loads.push(load)
            return load
        })
        const failure = new Error('offline')

        request()
        request()
        loads[0].error(failure)

        expect(loads).toHaveLength(2)
        expect(logged).toHaveBeenCalledWith(expect.any(String), failure)
        logged.mockRestore()
    })
})
