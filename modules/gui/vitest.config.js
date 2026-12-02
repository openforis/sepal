import {defineConfig, mergeConfig} from 'vitest/config'

import base from './vite.config.js'

// `npm test`: every test file runs in long-lived workers that keep the modules they import from file to file, so a
// file must mock no shared module differently from others and leave nothing registered, installed, stubbed or pending.
// `npm test -- --config vite.config.js` runs every file isolated, which tells whether a failure comes from sharing.
export default mergeConfig(base, defineConfig({
    test: {
        isolate: false
    }
}))
