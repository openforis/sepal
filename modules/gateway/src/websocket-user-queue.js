import {catchError, concatMap, defer, EMPTY, filter, finalize, groupBy, map, merge, mergeMap, ReplaySubject, scan, Subject, take, tap, throwIfEmpty, timeout} from 'rxjs'

import {getLogger} from '#sepal/log'

import {userTag} from './tag.js'

const log = getLogger('websocket/queue')

const LOOKUP_TIMEOUT_MS = 30 * 1000

export class UserQueue {
    #userStore
    #event$
    #servers
    #item$ = new Subject()
    #delivered$ = new Subject()

    constructor({userStore, event$, servers}) {
        this.#userStore = userStore
        this.#event$ = event$
        this.#servers = servers
        this.#item$.pipe(
            groupBy(({username}) => username, {duration: userItem$ => this.#drained$(userItem$)}),
            mergeMap(userItem$ => userItem$.pipe(
                concatMap(item => this.#deliverInOrder$(item))
            ))
        ).subscribe({
            error: error => log.error('Unexpected user queue stream error', error),
            complete: () => log.error('Unexpected user queue stream closed')
        })
    }

    publish(username, type, data) {
        this.#enqueue(username, type, user => this.#event$.next({type, data: {...data, user}}))
    }

    sendEvent(username, module, type, data = {}) {
        this.#enqueue(username, `${type} to ${module}`, user => this.#servers.sendEvent(module, type, {...data, user}))
    }

    forward(username, module, message) {
        this.#enqueue(username, `message to ${module}`, user => this.#servers.send(module, {...message, user}))
    }

    #enqueue(username, description, deliver) {
        this.#item$.next({username, description, deliver, user$: this.#lookUp(username)})
    }

    // Lookups start as items are queued, so a user's lookups overlap; only delivery waits for earlier items.
    #lookUp(username) {
        const user$ = new ReplaySubject(1)
        defer(() => this.#userStore.getUser$(username)).pipe(
            take(1),
            throwIfEmpty()
        ).subscribe(user$)
        return user$
    }

    #deliverInOrder$(item) {
        return this.#deliver$(item).pipe(
            timeout({first: LOOKUP_TIMEOUT_MS, with: () => this.#deliverLate(item)}),
            finalize(() => this.#delivered$.next(item.username))
        )
    }

    #deliverLate(item) {
        log.warn(`${userTag(item.username)} User lookup is slow, delivering ${item.description} out of order`)
        this.#deliver$(item).subscribe()
        return EMPTY
    }

    #deliver$({username, description, deliver, user$}) {
        return user$.pipe(
            tap(user => user
                ? deliver(user)
                : log.warn(`${userTag(username)} Unknown user, skipping ${description}`)
            ),
            catchError(error => {
                log.warn(`${userTag(username)} Failed to deliver ${description}`, error)
                return EMPTY
            })
        )
    }

    // Closes a user's group once everything it received is delivered, so a new group never runs beside an old one.
    #drained$(userItem$) {
        return merge(
            userItem$.pipe(map(() => 1)),
            this.#delivered$.pipe(filter(username => username === userItem$.key), map(() => -1))
        ).pipe(
            scan((pending, change) => pending + change, 0),
            filter(pending => pending === 0)
        )
    }
}
