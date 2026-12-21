import assert from 'node:assert/strict'
import {test} from 'node:test'

import {lastValueFrom} from 'rxjs'

import {terminal$} from './terminal.js'

test('a command killed by a signal fails', async () => {
    await assert.rejects(lastValueFrom(terminal$('sh', ['-c', 'kill -KILL $$'], {shell: false})))
})
