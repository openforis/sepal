import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {afterEach, beforeEach, describe, mock, test} from 'node:test'

import {of, Subject} from 'rxjs'
import {WebSocket} from 'ws'

import {CLIENT_DOWN, CLIENT_UP, CLIENT_VERSION_MISMATCH, GUI_VERSION, SUBSCRIPTION_DOWN, SUBSCRIPTION_UP, USER_DOWN, USER_UP} from '#sepal/event/definitions'

import {Clients} from './websocket-client.js'
import {initializeDownlink} from './websocket-downlink.js'
import {UserQueue} from './websocket-user-queue.js'

test('file commands use the logged-in user and client, ignoring forged routing identities', async () => {
    const {connect, forwarded} = aDownlink()
    const socket = connect('alice')
    const {clientId} = socket.sent.find(message => message.clientId)
    const commands = [{monitor: ['']}, {unmonitor: ['folder']}, {remove: 'folder'}]

    for (const data of commands) {
        socket.emit('message', JSON.stringify({
            module: 'user-files',
            user: {username: 'bob', admin: true},
            username: 'bob',
            clientId: 'bobs-client',
            subscriptionId: 'files',
            data
        }))
    }
    await delivered()

    assert.deepEqual(forwarded, commands.map(data => ({
        module: 'user-files',
        message: {user: {username: 'alice'}, clientId, subscriptionId: 'files', data}
    })))
})

test('a user\'s first client announces the user before the client, and the last client leaves before the user', async () => {
    const {connect, lifecycle} = aDownlink()
    const socket = connect('alice')
    subscribe(socket, 'user-files', 's1')

    socket.emit('close')
    await delivered()

    assert.deepEqual(lifecycle(), [USER_UP, CLIENT_UP, SUBSCRIPTION_UP, SUBSCRIPTION_DOWN, CLIENT_DOWN, USER_DOWN])
})

describe('user presence', () => {
    test('a user stays online while another tab is open, after one tab\'s socket fails', async () => {
        const {connect, userEvents} = aDownlink()
        const failing = connect('alice')
        connect('alice')

        failing.emit('error', new Error('ECONNRESET'))
        await delivered()

        assert.deepEqual(userEvents(), [USER_UP])
    })

    test('a user goes offline once when their last socket fails, and online again on reconnect', async () => {
        const {connect, userEvents} = aDownlink()
        const failing = connect('alice')

        failing.emit('error', new Error('ECONNRESET'))
        await delivered()
        connect('alice')
        await delivered()

        assert.deepEqual(userEvents(), [USER_UP, USER_DOWN, USER_UP])
    })
})

describe('heartbeat', () => {
    beforeEach(() => mock.timers.enable({apis: ['setInterval', 'setTimeout', 'Date']}))
    afterEach(() => mock.timers.reset())

    test('a client that stops answering heartbeats is disconnected', async () => {
        const {connect, clientEvents} = aDownlink()
        const socket = connect('alice')
        mock.timers.tick(HEARTBEAT_INTERVAL_MS)
        answerHeartbeat(socket)

        mock.timers.tick(2 * HEARTBEAT_INTERVAL_MS)
        await delivered()

        assert.deepEqual(clientEvents(), [CLIENT_UP, CLIENT_DOWN])
    })

    test('a client that closes with a heartbeat timeout pending is disconnected once', async () => {
        const {connect, clientEvents} = aDownlink()
        const socket = connect('alice')
        mock.timers.tick(HEARTBEAT_INTERVAL_MS)
        answerHeartbeat(socket)

        socket.emit('close')
        mock.timers.tick(3 * HEARTBEAT_INTERVAL_MS)
        await delivered()

        assert.deepEqual(clientEvents(), [CLIENT_UP, CLIENT_DOWN])
    })
})

describe('gui version', () => {
    test('a connecting client is told the gui version', () => {
        const {connect, guiVersion} = aDownlink()
        guiVersion.version = CURRENT

        const socket = connect('alice')

        assert.deepEqual(eventsSentTo(socket), [{type: GUI_VERSION, data: {version: CURRENT}}])
    })

    test('a connecting client is told nothing while the gui version is unknown', () => {
        const {connect} = aDownlink()

        const socket = connect('alice')

        assert.deepEqual(eventsSentTo(socket), [])
    })

    test('a new gui version is announced to every client, and older GUIs are told they are outdated', () => {
        const {connect, guiVersion} = aDownlink()
        const sockets = [connect('alice'), connect('bob')]

        guiVersion.change$.next(CURRENT)

        sockets.forEach(socket => assert.deepEqual(eventsSentTo(socket), [
            {type: GUI_VERSION, data: {version: CURRENT}},
            {type: CLIENT_VERSION_MISMATCH}
        ]))
    })

    test('a gui left without a version is not announced', () => {
        const {connect, guiVersion} = aDownlink()
        const socket = connect('alice')

        guiVersion.change$.next(undefined)

        assert.deepEqual(eventsSentTo(socket), [])
    })

    // GUIs from before the gateway announced the version report a build number when they connect
    test('a client reporting a build number is told it is outdated once the gui has a version', () => {
        const {connect, guiVersion} = aDownlink()
        guiVersion.version = CURRENT
        const socket = connect('alice')

        socket.emit('message', JSON.stringify({version: {buildNumber: '1234'}}))

        assert.deepEqual(eventsSentTo(socket).map(({type}) => type), [GUI_VERSION, CLIENT_VERSION_MISMATCH])
    })

    test('a client reporting a build number is told nothing while the gui has no version', () => {
        const {connect} = aDownlink()
        const socket = connect('alice')

        socket.emit('message', JSON.stringify({version: {buildNumber: '1234'}}))

        assert.deepEqual(eventsSentTo(socket), [])
    })
})

const CURRENT = 'bbbbbbbbbbbb'

const HEARTBEAT_INTERVAL_MS = 10 * 1000

const openSockets = []

afterEach(() => openSockets.splice(0).forEach(socket => socket.emit('close')))

const aDownlink = () => {
    const wss = new EventEmitter()
    const event$ = new Subject()
    const allEvents = []
    const forwarded = []
    const guiVersion = {version: undefined, change$: new Subject()}
    event$.subscribe(event => allEvents.push(event))
    const events = () => allEvents.map(({type}) => type)
    const servers = {
        list: () => [],
        send: (module, message) => forwarded.push({module, message})
    }
    const userStore = {getUser$: username => of({username})}
    initializeDownlink({
        servers,
        clients: Clients(),
        wss,
        userQueue: new UserQueue({userStore, event$, servers}),
        guiVersion
    })
    const connect = username => {
        const socket = aSocket()
        openSockets.push(socket)
        wss.emit('connection', socket, null, username, 'session')
        return socket
    }
    const userEvents = () => events().filter(type => [USER_UP, USER_DOWN].includes(type))
    const clientEvents = () => events().filter(type => [CLIENT_UP, CLIENT_DOWN].includes(type))
    return {connect, userEvents, clientEvents, lifecycle: events, forwarded, guiVersion}
}

// Like ws: terminate() emits 'close' asynchronously.
const aSocket = () => {
    const socket = new EventEmitter()
    socket.readyState = WebSocket.OPEN
    socket.sent = []
    socket.send = message => socket.sent.push(JSON.parse(message))
    socket.terminate = () => setImmediate(() => socket.emit('close'))
    return socket
}

const eventsSentTo = socket => socket.sent.filter(({event}) => event).map(({event}) => event)

const subscribe = (socket, module, subscriptionId) =>
    socket.emit('message', JSON.stringify({module, subscriptionId, subscribed: true}))

const answerHeartbeat = socket => socket.emit('message', JSON.stringify({hb: Date.now()}))

const delivered = () => new Promise(resolve => setImmediate(resolve))
