// The recipe module's gateway-websocket endpoint (module `recipe` in the gateway's webSocketEndpoints).
//
// A message only says which lists changed; the GUI reloads them over REST. One gateway connection carries
// every user's subscriptions, so the registry is per-connection state inside the protocol closure.

import {takeUntil} from 'rxjs'

import {getLogger} from '#sepal/log'
import {storedUsername} from '#sepal/username'
import {moduleWs$} from '#sepal/ws/module'

const log = getLogger('ws')

const ALL_LISTS = ['folders', 'recipes']

export const createRecipeWsProtocol = ({changes$}) =>
    ({send, stop$}) => {
        // subscriptionId → {username, clientId}
        const subscriptions = new Map()

        const forgetWhere = predicate => {
            for (const [subscriptionId, subscription] of subscriptions) {
                if (predicate(subscription)) {
                    subscriptions.delete(subscriptionId)
                }
            }
        }

        const onSubscriptionUp = ({user, clientId, subscriptionId}) => {
            subscriptions.set(subscriptionId, {username: storedUsername(user.username), clientId})
            send({clientId, subscriptionId, data: {changed: ALL_LISTS}})
        }

        const onChange = ({username, changed}) => {
            const stored = storedUsername(username)
            if ([...subscriptions.values()].some(subscription => subscription.username === stored)) {
                send({username: stored, data: {changed}})
            }
        }

        const EVENT_HANDLERS = {
            subscriptionUp: onSubscriptionUp,
            subscriptionDown: ({subscriptionId}) => subscriptions.delete(subscriptionId),
            clientDown: ({clientId}) => forgetWhere(subscription => subscription.clientId === clientId),
            userDown: ({user}) => {
                const username = storedUsername(user.username)
                forgetWhere(subscription => subscription.username === username)
            }
        }

        changes$
            .pipe(takeUntil(stop$))
            .subscribe({
                next: onChange,
                error: error => log.error('Unexpected changes$ stream error', error)
            })

        return message => {
            const {event, user, clientId, subscriptionId} = message
            const handler = event && EVENT_HANDLERS[event]
            if (handler) {
                handler({user, clientId, subscriptionId})
            } else {
                log.trace(() => `Ignoring message: ${JSON.stringify(message)}`)
            }
        }
    }

export const createRecipeWs = ({changes$}) =>
    moduleWs$(createRecipeWsProtocol({changes$}))
