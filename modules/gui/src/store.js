import {selectFrom} from '~/stateUtils'

let storeInstallation = {store: null}
const storeInitListeners = []

export const initStore = store => {
    const previous = storeInstallation
    const installation = {store}
    storeInstallation = installation
    storeInitListeners.forEach(listener => listener(store))
    return () => {
        if (storeInstallation === installation) {
            storeInstallation = previous
        }
    }
}

// returns an unsubscribe function (no-op until the deferred subscribe runs)
export const subscribe = (path, listener) => {
    let unsubscribe = () => {}
    const doSubscribe = () => {
        unsubscribe = currentStore().subscribe(() => listener(select(path)))
    }
    if (currentStore()) {
        doSubscribe()
    } else {
        storeInitListeners.push(doSubscribe)
    }
    return () => unsubscribe()
}

// The store installed, whose session (recipeSession.js) code acting on it as the user does uses.
export const currentStore = () =>
    storeInstallation.store

// only used by route.js
export const state = () =>
    currentStore().getState() || {}

// only used by action-builder.js, and recipe commits (derivedResult.js)
export const dispatch = action =>
    currentStore().dispatch(action)

export const select = (...path) =>
    selectFrom(state(), path)

