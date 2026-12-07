import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {after, describe, mock, test} from 'node:test'

import express from 'express'

// The gui's version read over real HTTP from a stand-in gui, and the gui's startup message to a real Express route.

const listen = app => new Promise(resolve => {
    const server = createServer(app)
    server.listen(0, '127.0.0.1', () => resolve(server))
})

const gui = {answer: (_req, res) => res.status(404).end()}
const guiServer = await listen((req, res) => gui.answer(req, res))

mock.module('../config/modules.json', {
    exports: {
        default: {gui: `127.0.0.1:${guiServer.address().port}`}
    }
})

const {guiStartedRoute, readGuiVersion} = await import('./guiVersionRoute.js')

describe('readGuiVersion', () => {
    test('reads the version the gui serves', async () => {
        gui.answer = json({version: 'bbbbbbbbbbbb'})

        assert.equal(await readGuiVersion(), 'bbbbbbbbbbbb')
    })

    test('reads no version from a gui that serves none', async () => {
        for (const answer of [
            (_req, res) => res.writeHead(404).end(),
            (_req, res) => res.writeHead(200, {'Content-Type': 'text/html'}).end('<html></html>'),
            json({version: 'v1'})
        ]) {
            gui.answer = answer

            assert.equal(await readGuiVersion(), undefined)
        }
    })

    test('fails while the gui cannot answer', async () => {
        gui.answer = (_req, res) => res.writeHead(502).end()

        await assert.rejects(readGuiVersion())
    })
})

describe('POST /gui/started', () => {
    test('answers 204 and refreshes the gui version', async () => {
        const guiVersion = {refresh: mock.fn(async () => {})}
        const app = express()
        app.post('/gui/started', guiStartedRoute(guiVersion))
        const server = await listen(app)

        const response = await fetch(`http://127.0.0.1:${server.address().port}/gui/started`, {method: 'POST'})
        await new Promise(resolve => server.close(resolve))

        assert.equal(response.status, 204)
        assert.equal(guiVersion.refresh.mock.callCount(), 1)
    })
})

after(() => new Promise(resolve => guiServer.close(resolve)))

const json = body => (_req, res) =>
    res.writeHead(200, {'Content-Type': 'application/json'}).end(JSON.stringify(body))
