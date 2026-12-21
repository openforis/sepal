import {takeUntil} from 'rxjs'

import {getLogger} from '#sepal/log'
import {moduleWs$} from '#sepal/ws/module'

import {spendingAsMap} from './dto.js'

const log = getLogger('ws')

const ADMIN_ROLE = 'application_admin'

const asPayload = ({budgetUpdateRequest, ...spending}) => ({spending, budgetUpdateRequest})

const isAdmin = user => !!user.roles?.includes(ADMIN_ROLE)

const createBudgetWsProtocol = ({budgetManager, spending$, budgetChange$}) =>
    ({send, stop$}) => {
        // subscriptionId → {username, clientId, watchesUsers}
        const subscriptions = new Map()

        const subscribedUsernames = () =>
            new Set([...subscriptions.values()].map(({username}) => username))

        const sendSnapshot = async ({username, clientId, subscriptionId}) => {
            try {
                send({clientId, subscriptionId, data: asPayload(await budgetManager.userSpending(username))})
            } catch (error) {
                log.error(`Failed to send spending snapshot for ${username}`, error)
            }
        }

        const onSpending = ({username, spending}) => {
            if (subscribedUsernames().has(username)) {
                send({username, data: asPayload(spending)})
            }
        }

        const onBudgetChange = ({username, report}) => {
            const data = {userBudget: {username, quota: spendingAsMap(report)}}
            for (const [subscriptionId, {clientId, watchesUsers}] of subscriptions) {
                if (watchesUsers) {
                    send({clientId, subscriptionId, data})
                }
            }
        }

        const watchUsers = ({user, subscriptionId}) => {
            const subscription = subscriptions.get(subscriptionId)
            if (!isAdmin(user)) {
                log.warn(`Ignoring request to watch all users from non-admin ${user.username}`)
            } else if (subscription) {
                subscription.watchesUsers = true
            }
        }

        const onSubscriptionUp = ({user: {username}, clientId, subscriptionId}) => {
            subscriptions.set(subscriptionId, {username, clientId})
            sendSnapshot({username, clientId, subscriptionId})
        }

        const onSubscriptionDown = ({subscriptionId}) => {
            subscriptions.delete(subscriptionId)
        }

        const onClientDown = ({clientId}) => {
            for (const [subscriptionId, subscription] of subscriptions) {
                if (subscription.clientId === clientId) {
                    subscriptions.delete(subscriptionId)
                }
            }
        }

        const onUserDown = ({user: {username}}) => {
            for (const [subscriptionId, subscription] of subscriptions) {
                if (subscription.username === username) {
                    subscriptions.delete(subscriptionId)
                }
            }
        }

        const onUserUpdated = ({user}) => {
            if (!isAdmin(user)) {
                for (const subscription of subscriptions.values()) {
                    if (subscription.username === user.username) {
                        subscription.watchesUsers = false
                    }
                }
            }
        }

        const EVENT_HANDLERS = {
            subscriptionUp: onSubscriptionUp,
            subscriptionDown: onSubscriptionDown,
            clientDown: onClientDown,
            userDown: onUserDown,
            userUpdated: onUserUpdated,
        }

        spending$
            .pipe(takeUntil(stop$))
            .subscribe({
                next: value => onSpending(value),
            })

        budgetChange$
            .pipe(takeUntil(stop$))
            .subscribe({
                next: change => onBudgetChange(change),
            })

        return message => {
            const {event, user, data, clientId, subscriptionId} = message
            if (event) {
                const handler = EVENT_HANDLERS[event]
                if (handler) {
                    handler({user, clientId, subscriptionId})
                }
            } else if (data) {
                if (data.refresh) {
                    sendSnapshot({username: user.username, clientId, subscriptionId})
                } else if (data.watchUsers) {
                    watchUsers({user, subscriptionId})
                } else {
                    log.warn('Unsupported message data:', data)
                }
            } else {
                log.warn('Unsupported message:', message)
            }
        }
    }

const createBudgetWs = ({budgetManager, spending$, budgetChange$}) =>
    moduleWs$(createBudgetWsProtocol({budgetManager, spending$, budgetChange$}))

export {createBudgetWs, createBudgetWsProtocol}
