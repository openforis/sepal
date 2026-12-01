import {afterEach, beforeEach} from 'vitest'

const LANGUAGE_KEY = 'sepal:language'

// The sessions panels are read in the real English catalogue; the language the browser had is put back afterwards.
export const useEnglish = () => {
    let stored
    beforeEach(() => {
        stored = localStorage.getItem(LANGUAGE_KEY)
        localStorage.setItem(LANGUAGE_KEY, 'en')
    })
    afterEach(() => {
        stored === null ? localStorage.removeItem(LANGUAGE_KEY) : localStorage.setItem(LANGUAGE_KEY, stored)
    })
}

export const aSession = overrides => ({
    id: 's1',
    instanceType: {name: 't3a.small', tag: 't1', cpuCount: 1, gpuCount: 0, ramGiB: 2, hourlyCost: 0.0204},
    sshLogin: 'alice+humble-robin@ssh.sepal.io',
    creationTime: '2026-08-17T07:17:29.000Z',
    costSinceCreation: 0.04,
    apps: [],
    terminals: 0,
    usage: {cpuPct: 12.4, ramPct: 34.6, gpuPct: null, netBytesPerS: 1234},
    expiry: {state: 'NONE', timeoutTime: '2026-08-17T09:22:26.000Z', notifiedTime: null, closeTime: null},
    ...overrides
})
