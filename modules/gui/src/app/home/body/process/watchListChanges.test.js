import {Subject} from 'rxjs'
import {beforeEach, describe, expect, it, vi} from 'vitest'

const loads = vi.hoisted(() => ({folders: 0, recipes: 0}))

vi.mock('./recipe', async () => {
    const {EMPTY, defer} = await import('rxjs')
    return {
        loadFolders$: () => defer(() => {
            loads.folders++
            return EMPTY
        }),
        loadRecipes$: () => defer(() => {
            loads.recipes++
            return EMPTY
        })
    }
})

const {watchListChanges} = await import('./watchListChanges')

beforeEach(() => {
    loads.folders = 0
    loads.recipes = 0
})

describe('watchListChanges', () => {
    it('reloads only the lists a change names', () => {
        const downstream$ = new Subject()
        watchListChanges(downstream$)

        downstream$.next({data: {changed: ['folders']}})
        expect(loads).toEqual({folders: 1, recipes: 0})

        downstream$.next({data: {changed: ['recipes']}})
        expect(loads).toEqual({folders: 1, recipes: 1})
    })

    it('reloads both lists when a subscription comes up again after a reconnect', () => {
        const downstream$ = new Subject()
        watchListChanges(downstream$)

        downstream$.next({ready: true})
        downstream$.next({data: {changed: ['folders', 'recipes']}})
        downstream$.next({ready: false})
        downstream$.next({ready: true})
        downstream$.next({data: {changed: ['folders', 'recipes']}})

        expect(loads).toEqual({folders: 2, recipes: 2})
    })

    it('stops reloading once unsubscribed', () => {
        const downstream$ = new Subject()
        watchListChanges(downstream$).unsubscribe()

        downstream$.next({data: {changed: ['folders']}})

        expect(loads.folders).toBe(0)
    })
})
