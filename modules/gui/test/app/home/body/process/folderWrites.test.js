import {Subject} from 'rxjs'
import {describe, expect, it} from 'vitest'

import {folderWrites} from '~/app/home/body/process/folderWrites'

describe('folderWrites', () => {
    it('counts a write as pending until it settles and raises the sequence when it starts', () => {
        const before = folderWrites.mark()
        const write = new Subject()

        const subscription = folderWrites.track(write).subscribe()
        const during = folderWrites.mark()
        write.next('answer')
        expect(folderWrites.mark().pending).toBe(during.pending)
        write.complete()

        expect(during.sequence).toBeGreaterThan(before.sequence)
        expect(during.pending).toBe(before.pending + 1)
        expect(folderWrites.mark().pending).toBe(before.pending)
        subscription.unsubscribe()
    })

    it('settles a write that fails or is abandoned', () => {
        const before = folderWrites.mark()
        const failing = new Subject()
        const abandoned = new Subject()
        folderWrites.track(failing).subscribe({error: () => {}})
        const subscription = folderWrites.track(abandoned).subscribe()

        failing.error(new Error('refused'))
        subscription.unsubscribe()

        expect(folderWrites.mark().pending).toBe(before.pending)
    })

    it('completes idle$ once no write is pending', () => {
        const write = new Subject()
        folderWrites.track(write).subscribe()
        let idle = false
        folderWrites.idle$().subscribe({complete: () => idle = true})

        expect(idle).toBe(false)
        write.complete()
        expect(idle).toBe(true)
    })
})
