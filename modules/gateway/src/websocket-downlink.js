import {catchError, debounceTime, EMPTY, filter, firstValueFrom, groupBy, interval, map, mergeMap, scan, Subject, takeUntil} from 'rxjs'
import {v4 as uuid} from 'uuid'

import {CLIENT_DOWN, CLIENT_UP, CLIENT_VERSION_MISMATCH, GUI_VERSION, SUBSCRIPTION_DOWN, SUBSCRIPTION_UP, USER_DOWN, USER_UP} from '#sepal/event/definitions'
import {getLogger} from '#sepal/log'

import {clientTag, moduleTag, userTag} from './tag.js'

const log = getLogger('websocket/downlink')

const HEARTBEAT_INTERVAL_MS = 10 * 1000

const initializeDownlink = ({servers, clients, wss, userStore, event$, guiVersion}) => {

    const heartbeatResponse$ = new Subject()
    const client$ = new Subject()

    heartbeatResponse$.pipe(
        groupBy(({clientId}) => clientId, {
            duration: clientId$ => clientDisconnected$(clientId$.key)
        }),
        mergeMap(clientId$ =>
            clientId$.pipe(
                debounceTime(HEARTBEAT_INTERVAL_MS * 2),
                // Unsubscribes before the duration completes the group, which would flush a pending timeout.
                takeUntil(clientDisconnected$(clientId$.key))
            )
        )
    ).subscribe({
        next: ({username, clientId}) => onClientDisconnected(username, clientId),
        error: error => log.error('Unexpected heartbeatResponse$ stream error', error),
        complete: () => log.error('Unexpected heartbeatResponse$ stream closed')
    })

    const user$ = client$.pipe(
        groupBy(({username}) => username),
        mergeMap(username$ => username$.pipe(
            scan(({count}, {username, connected = false, disconnected = false}) => ({
                username,
                count: count + (connected ? 1 : 0) + (disconnected ? -1 : 0),
                connected: !!(count === 0 && connected),
                disconnected: !!(count === 1 && disconnected),
            }), {
                count: 0
            })
        ))
    )

    const userConnected$ = user$.pipe(
        filter(({connected}) => connected),
        mergeMap(({username}) =>
            userStore.getUser$(username).pipe(
                map(user => ({username, user})),
                catchError(error => {
                    log.error(`${userTag(username)} failed to get user`, error)
                    return EMPTY
                })
            )
        )
    )

    const userDisconnected$ = user$.pipe(
        filter(({disconnected}) => disconnected),
        mergeMap(({username}) =>
            userStore.getUser$(username).pipe(
                map(user => ({username, user})),
                catchError(error => {
                    log.error(`${userTag(username)} failed to get user`, error)
                    return EMPTY
                })
            )
        )
    )

    userConnected$.subscribe({
        next: ({username, user}) => {
            if (user) {
                log.info(`${userTag(username)} connected`)
                event$.next({type: USER_UP, data: {user}})
            } else {
                log.warn(`${userTag(username)} connected, but not found in user store`)
            }
        },
        error: error => log.error('Unexpected userConnected$ stream error', error),
        complete: () => log.error('Unexpected userConnected$ stream closed')
    })

    userDisconnected$.subscribe({
        next: ({username, user}) => {
            if (user) {
                log.info(`${userTag(username)} disconnected`)
                event$.next({type: USER_DOWN, data: {user}})
            } else {
                log.warn(`${userTag(username)} disconnected, but not found in user store`)
            }
        },
        error: error => log.error('Unexpected userDisconnected$ stream error', error),
        complete: () => log.error('Unexpected userDisconnected$ stream closed')
    })

    const clientDisconnected$ = clientId =>
        client$.pipe(
            filter(({clientId: currentClientId, disconnected}) => currentClientId === clientId && disconnected)
        )

    const onClientConnected = (ws, username, sessionId) => {
        const clientId = uuid()
        log.info(`${clientTag(username, clientId)} connected`)

        const heartbeatRequest$ = interval(HEARTBEAT_INTERVAL_MS).pipe(
            map(() => Date.now())
        )

        heartbeatRequest$.pipe(
            takeUntil(clientDisconnected$(clientId))
        ).subscribe({
            next: hb => {
                log.trace(`Sending heartbeat to user ${username}:`, hb)
                clients.send(clientId, {hb})
            },
            error: error => log.error('Unexpected heartbeatRequest$ stream error', error),
            complete: () => log.debug(`${clientTag(username, clientId)} heartbeat stopped`)
        })

        clients.add(username, clientId, ws, sessionId)
        client$.next({username, clientId, connected: true})

        ws.on('message', message => onClientMessage(username, clientId, message))
        ws.on('error', error => onClientError(username, clientId, error))
        ws.on('close', () => onClientDisconnected(username, clientId))

        // Tell the browser its own clientId, so it can tag sandbox start/release requests
        // with it (the worker stores it as the app association's owner; a reconnect gets a
        // fresh id and re-asserts).
        clients.send(clientId, {clientId})
        clients.send(clientId, {modules: {state: servers.list()}})
        guiVersion.version && clients.sendEventToClient(username, clientId, GUI_VERSION, {version: guiVersion.version})
        event$.next({type: CLIENT_UP, data: {username, clientId}})
    }

    const onClientMessage = (username, clientId, message) => {
        if (message) {
            try {
                const {version, hb, module, subscriptionId, subscribed, unsubscribed, data} = JSON.parse(message)
                if (version) {
                    onVersion(username, clientId)
                } else if (hb) {
                    onHeartbeat(username, clientId, hb)
                } else if (subscribed) {
                    onSubscribed(username, clientId, subscriptionId, module)
                } else if (unsubscribed) {
                    onUnsubscribed(username, clientId, subscriptionId, module)
                } else if (data) {
                    onData(username, clientId, subscriptionId, module, data)
                } else {
                    log.warn('Unsupported client message:', message.toString())
                }
            } catch (error) {
                log.error('Could not parse client message:', error)
            }
        }
    }

    // Only GUIs from before the gateway announced the gui version report theirs, as a build number
    const onVersion = (username, clientId) => {
        if (guiVersion.version) {
            log.info(`${clientTag(username, clientId)} runs a gui from before ${guiVersion.version}`)
            clients.sendEventToClient(username, clientId, CLIENT_VERSION_MISMATCH)
        }
    }

    const onHeartbeat = (username, clientId, hb) => {
        log.trace('Heartbeat reply received', hb)
        // A reply racing the disconnect would open a heartbeat group no disconnect ever ends.
        if (clients.has(clientId)) {
            heartbeatResponse$.next({username, clientId})
        }
    }

    const onSubscribed = (username, clientId, subscriptionId, module) => {
        clients.addSubscription(clientId, subscriptionId, module)
        event$.next({type: SUBSCRIPTION_UP, data: {module, username, clientId, subscriptionId}})
    }

    const onUnsubscribed = (username, clientId, subscriptionId, module) => {
        clients.removeSubscription(clientId, subscriptionId)
        event$.next({type: SUBSCRIPTION_DOWN, data: {module, username, clientId, subscriptionId}})
    }

    const onData = (username, clientId, subscriptionId, module, data) => {
        if (log.isTrace()) {
            log.trace(`Forwarding message to ${moduleTag(module)}:`, data)
        } else {
            log.debug(`Forwarding message to ${moduleTag(module)}`)
        }
        firstValueFrom(userStore.getUser$(username))
            .then(user => servers.send(module, {user, clientId, subscriptionId, data}))
            .catch(error => log.error(`${userTag(username)} failed to get user when forwarding message to ${moduleTag(module)}`, error))
    }

    const onClientError = (username, clientId, error) => {
        log.error(`${clientTag(username, clientId)} error:`, error)
        disconnect(username, clientId)
    }

    const onClientDisconnected = (username, clientId) => {
        log.info(`${clientTag(username, clientId)} disconnected`)
        disconnect(username, clientId)
    }

    const disconnect = (username, clientId) => {
        // remove() terminates the socket, whose 'close' (or an 'error' then 'close') lands here again.
        if (!clients.has(clientId)) {
            return
        }
        client$.next({username, clientId, disconnected: true})
        Object.entries(clients.getSubscriptions(clientId)).forEach(([subscriptionId, module]) => {
            clients.removeSubscription(clientId, subscriptionId)
            event$.next({type: SUBSCRIPTION_DOWN, data: {module, username, clientId, subscriptionId}})
        })
        event$.next({type: CLIENT_DOWN, data: {username, clientId}})
        clients.remove(clientId)
    }

    const onGuiVersion = version => {
        clients.broadcastEvent(GUI_VERSION, {version})
        // The only message GUIs from before the gateway announced the gui version understand
        clients.broadcastEvent(CLIENT_VERSION_MISMATCH)
    }

    guiVersion.change$.pipe(
        filter(version => version)
    ).subscribe({
        next: version => onGuiVersion(version),
        error: error => log.error('Unexpected gui version stream error', error),
        complete: () => log.error('Unexpected gui version stream closed')
    })

    wss.on('connection', (ws, _req, username, sessionId) =>
        onClientConnected(ws, username, sessionId)
    )
}

export {initializeDownlink}
