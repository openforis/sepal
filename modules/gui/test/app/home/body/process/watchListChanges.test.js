import {defer, EMPTY, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'

import * as recipes from '~/app/home/body/process/recipe'
import {watchListChanges} from '~/app/home/body/process/watchListChanges'

import {stubPanelFunctions} from './recipeSession/panelDependencies.test.fixtures'

const loads = {folders: 0, recipes: 0}

stubPanelFunctions(recipes, {
    loadFolders$: () => defer(() => {
        loads.folders++
        return EMPTY
    }),
    loadRecipes$: () => defer(() => {
        loads.recipes++
        return EMPTY
    })
})

let downstream$

afterEach(() => downstream$.complete())

beforeEach(() => {
    downstream$ = new Subject()
    loads.folders = 0
    loads.recipes = 0
})

describe('watchListChanges', () => {
    it('reloads only the lists a change names', () => {
        watchListChanges(downstream$)

        downstream$.next({data: {changed: ['folders']}})
        expect(loads).toEqual({folders: 1, recipes: 0})

        downstream$.next({data: {changed: ['recipes']}})
        expect(loads).toEqual({folders: 1, recipes: 1})
    })

    it('reloads both lists when a subscription comes up again after a reconnect', () => {
        watchListChanges(downstream$)

        downstream$.next({ready: true})
        downstream$.next({data: {changed: ['folders', 'recipes']}})
        downstream$.next({ready: false})
        downstream$.next({ready: true})
        downstream$.next({data: {changed: ['folders', 'recipes']}})

        expect(loads).toEqual({folders: 2, recipes: 2})
    })

    it('stops reloading once unsubscribed', () => {
        watchListChanges(downstream$).unsubscribe()

        downstream$.next({data: {changed: ['folders']}})

        expect(loads.folders).toBe(0)
    })
})
