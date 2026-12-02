import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {GuiVersion} from './guiVersion.js'

describe('GuiVersion', () => {
    test('a version read becomes the gui version and is announced', async () => {
        const {guiVersion, gui, announced} = aGuiVersion()
        gui.serves(CURRENT)

        await guiVersion.refresh()

        assert.equal(guiVersion.version, CURRENT)
        assert.deepEqual(announced, [CURRENT])
    })

    test('reading the same version again announces nothing', async () => {
        const {guiVersion, gui, announced} = aGuiVersion()
        gui.serves(CURRENT)
        await guiVersion.refresh()

        await guiVersion.refresh()

        assert.deepEqual(announced, [CURRENT])
    })

    test('a new version is announced', async () => {
        const {guiVersion, gui, announced} = aGuiVersion()
        gui.serves(CURRENT)
        await guiVersion.refresh()
        gui.serves(NEWER)

        await guiVersion.refresh()

        assert.deepEqual(announced, [CURRENT, NEWER])
    })

    test('a gui answering with no version leaves no gui version', async () => {
        const {guiVersion, gui} = aGuiVersion()
        gui.serves(CURRENT)
        await guiVersion.refresh()
        gui.serves(undefined)

        await guiVersion.refresh()

        assert.equal(guiVersion.version, undefined)
    })

    test('the gui version is kept while the gui cannot be reached', async () => {
        const {guiVersion, gui, announced} = aGuiVersion()
        gui.serves(CURRENT)
        await guiVersion.refresh()
        gui.isUnreachable()

        await guiVersion.refresh()

        assert.equal(guiVersion.version, CURRENT)
        assert.deepEqual(announced, [CURRENT])
    })

    test('passes the read options on to the gui read', async () => {
        const {guiVersion, gui} = aGuiVersion()
        gui.serves(CURRENT)

        await guiVersion.refresh({untilReachable: true})

        assert.deepEqual(gui.readOptions, [{untilReachable: true}])
    })
})

const CURRENT = 'bbbbbbbbbbbb'
const NEWER = 'cccccccccccc'

const aGuiVersion = () => {
    const gui = aGui()
    const guiVersion = new GuiVersion(options => gui.read(options))
    const announced = []
    guiVersion.change$.subscribe(version => announced.push(version))
    return {guiVersion, gui, announced}
}

const aGui = () => {
    let answer = () => Promise.resolve(undefined)
    const readOptions = []
    return {
        readOptions,
        serves: version => {
            answer = () => Promise.resolve(version)
        },
        isUnreachable: () => {
            answer = () => Promise.reject(new Error('connect ECONNREFUSED'))
        },
        read: options => {
            readOptions.push(options)
            return answer()
        }
    }
}
