import assert from 'node:assert/strict'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import Path from 'node:path'
import {after, before, describe, it} from 'node:test'

import {getFiles} from './filesystem.js'

describe('getFiles', () => {
    let dir

    before(async () => {
        dir = await mkdtemp(Path.join(tmpdir(), 'r-proxy-filesystem-'))
    })

    after(async () => {
        await rm(dir, {recursive: true, force: true})
    })

    it('lists the files in a directory', async () => {
        await writeFile(Path.join(dir, 'pkg_1.0.tar.gz'), '')

        assert.deepEqual(await getFiles(dir), ['pkg_1.0.tar.gz'])
    })

    it('treats a missing directory as empty', async () => {
        assert.deepEqual(await getFiles(Path.join(dir, 'missing')), [])
    })
})
