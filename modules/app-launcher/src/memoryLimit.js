import os from 'node:os'

// No app container may take more than half the host's memory, as no SEPAL service may.
export const MAX_CONTAINER_MEMORY = Math.floor(os.totalmem() / 2)

// A compose override capping every service of the resolved project (`docker compose config --format json`) at
// maxMemory. A service's own smaller limit stands. Compose rejects a service whose mem_limit and
// deploy.resources.limits.memory differ, so a service setting the latter gets the cap on both.
export const memoryLimitOverride = (project, maxMemory) => ({
    services: Object.fromEntries(
        Object.entries(project.services || {}).map(([name, service]) => {
            const deployLimit = service.deploy?.resources?.limits?.memory
            const limit = Math.min(maxMemory, ...[service.mem_limit, deployLimit].filter(isLimit).map(Number))
            return [name, {
                mem_limit: limit,
                ...(isLimit(deployLimit) ? {deploy: {resources: {limits: {memory: String(limit)}}}} : {})
            }]
        })
    )
})

const isLimit = value => value !== undefined && value !== null && Number(value) > 0
