import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {memoryLimitOverride} from './memoryLimit.js'

const MAX = 8 * GiB()

describe('memoryLimitOverride', () => {
    it('caps a service without a limit at the maximum', () => {
        const project = aProject({app: {}})

        const override = memoryLimitOverride(project, MAX)

        assert.deepEqual(override.services.app, {mem_limit: MAX})
    })

    it('lowers a mem_limit above the maximum', () => {
        const project = aProject({app: {mem_limit: 2 * MAX}})

        const override = memoryLimitOverride(project, MAX)

        assert.deepEqual(override.services.app, {mem_limit: MAX})
    })

    it('keeps a mem_limit below the maximum', () => {
        const project = aProject({app: {mem_limit: GiB()}})

        const override = memoryLimitOverride(project, MAX)

        assert.deepEqual(override.services.app, {mem_limit: GiB()})
    })

    it('caps a deploy memory limit on both settings, so compose accepts them', () => {
        const project = aProject({app: {deploy: {resources: {limits: {memory: String(2 * MAX)}}}}})

        const override = memoryLimitOverride(project, MAX)

        assert.deepEqual(override.services.app, {mem_limit: MAX, deploy: {resources: {limits: {memory: String(MAX)}}}})
    })

    it('caps every service of the project', () => {
        const project = aProject({app: {}, redis: {}})

        const override = memoryLimitOverride(project, MAX)

        assert.deepEqual(Object.keys(override.services), ['app', 'redis'])
    })
})

function aProject(services) {
    return {name: 'app', services: Object.fromEntries(
        Object.entries(services).map(([name, service]) => [name, {image: 'app', ...service}])
    )}
}

function GiB() {
    return 1024 * 1024 * 1024
}
