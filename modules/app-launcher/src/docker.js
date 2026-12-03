import fs from 'node:fs/promises'
import path from 'node:path'

import Docker from 'dockerode'

import {getLogger} from '#sepal/log'

import {deployEnvironment} from './config.js'
import {getCurrentCommitHash} from './git.js'
import {MAX_CONTAINER_MEMORY, memoryLimitOverride} from './memoryLimit.js'
import executeCommand from './terminal.js'

const log = getLogger('appsService')

const getAppPath = appName => `/var/lib/sepal/app-launcher/apps/${appName}`
const MEMORY_LIMITS_DIR = '/var/lib/sepal/app-launcher/memory-limits'
const APPS_NETWORK_FILE = new URL('../config/apps-network.yml', import.meta.url).pathname

const docker = new Docker()

const MAX_RETRIES = 3
const RETRY_DELAY_MS = 5000

const pathExists = async filepath => {
    try {
        await fs.access(filepath)
        return true
    } catch {
        return false
    }
}

const composeFiles = async (appPath, includeOverride = true) => {
    const files = [path.join(appPath, 'docker-compose.yml')]
    if (
        includeOverride &&
    deployEnvironment === 'DEV' &&
    await pathExists(path.join(appPath, 'docker-compose.override.yml'))
    ) {
        files.push(path.join(appPath, 'docker-compose.override.yml'))
    }
    files.push(APPS_NETWORK_FILE)
    return files.flatMap(f => ['--file', f])
}

const cleanupAppImages = async (appName, repository) => {
    try {
        log.info(`Cleaning up old images for app ${appName}...`)
        await executeCommand('docker', ['image', 'prune', '-f', '--filter', `label=org.opencontainers.image.source=${repository}`])
        log.info(`Cleaned up old images for app ${appName}`)
    } catch (error) {
        log.warn(`Failed to cleanup images for app ${appName}: ${error.message}`)
    }
}

const buildAndRestart = async (appName, repository) => {
    const appPath = getAppPath(appName)
    let attempt = 1
    while (attempt <= MAX_RETRIES) {
        try {
            log.info(`Building Docker image for ${appName} (Attempt ${attempt})...`)
            const gitCommit = await getCurrentCommitHash(appPath)
            const composeFilesArgs = await composeFiles(appPath)
            await executeCommand('docker', [
                'compose', ...composeFilesArgs, 'build', '--build-arg', `GIT_COMMIT=${gitCommit}`
            ], {cwd: appPath, env: {...process.env, GIT_COMMIT: gitCommit}})
            log.info('Docker image built successfully')
            
            if (repository) {
                await cleanupAppImages(appName, repository)
            }
            
            await startContainer(appName)
            return
        } catch (error) {
            log.error(`Build attempt ${attempt} failed: ${error.message}`)
            if (attempt === MAX_RETRIES) {
                throw new Error(`Failed to build Docker image after ${MAX_RETRIES} attempts: ${error.message}`, {cause: error})
            }
            attempt++
            await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS))
        }
    }
}

const startContainer = async appName => {
    const appPath = getAppPath(appName)
    
    try {
        log.info(`Starting ${appName} container...`)
        const composeFilesArgs = await composeFiles(appPath)
        const memoryLimitFile = await writeMemoryLimitOverride(appName, appPath, composeFilesArgs)
        await executeCommand('docker', [
            'compose', ...composeFilesArgs, '--file', memoryLimitFile, 'up', '-d'
        ], {cwd: appPath})
        
        const containerRunning = await isContainerRunning(appName)
        if (!containerRunning) {
            throw new Error('Container is not running as expected after startup')
        }
        log.info('Container started successfully')
    } catch (error) {
        log.error(`Failed to start container for ${appName}: ${error.message}`)
        throw error
    }
}

const writeMemoryLimitOverride = async (appName, appPath, composeFilesArgs) => {
    const {stdout} = await executeCommand('docker', [
        'compose', ...composeFilesArgs, 'config', '--format', 'json'
    ], {cwd: appPath, showStdOut: false})
    const file = path.join(MEMORY_LIMITS_DIR, `${appName}.json`)
    await fs.mkdir(MEMORY_LIMITS_DIR, {recursive: true})
    await fs.writeFile(file, JSON.stringify(memoryLimitOverride(JSON.parse(stdout), MAX_CONTAINER_MEMORY)))
    return file
}

const isContainerRunning = async appName => {
    try {
        const {containerInstance} = await getContainerInstance(appName)
        const inspectData = await containerInstance.inspect()
        return inspectData.State.Status === 'running'
    } catch (error) {
        if (error.message.includes('Container not found')) {
            return false
        }
        log.error(`Failed to check if container is running: ${error.message}`)
        return false
    }
}

const getContainerStats = async containerId => {
    try {
        const containerInstance = docker.getContainer(containerId)
        const stats = await containerInstance.stats({stream: false})
        
        const {memory_stats: {usage: memoryUsage, limit: memoryLimit}} = stats
        
        const memoryPercent = ((memoryUsage / memoryLimit) * 100).toFixed(2)
        const memoryUsageMB = (memoryUsage / (1024 * 1024)).toFixed(2)
        const memoryLimitMB = (memoryLimit / (1024 * 1024)).toFixed(2)
        
        return {
            memoryUsage: `${memoryUsageMB} MB`,
            memoryLimit: `${memoryLimitMB} MB`,
            memoryPercent: `${memoryPercent}%`,
            cpuPercent: calculateCPUPercentage(stats)
        }
    } catch (error) {
        log.warn(`Failed to get container stats: ${error.message}`)
        return {
            memoryUsage: 'N/A',
            memoryLimit: 'N/A',
            memoryPercent: 'N/A',
            cpuPercent: 'N/A'
        }
    }
}

const calculateCPUPercentage = stats => {
    try {
        const {
            cpu_stats: {
                cpu_usage: {total_usage: currentCpuUsage},
                system_cpu_usage: currentSystemUsage,
                online_cpus: cpuCount
            },
            precpu_stats: {
                cpu_usage: {total_usage: prevCpuUsage},
                system_cpu_usage: prevSystemUsage
            }
        } = stats
        
        const cpuDelta = currentCpuUsage - prevCpuUsage
        const systemDelta = currentSystemUsage - prevSystemUsage
        const actualCpuCount = cpuCount || stats.cpu_stats.cpu_usage.percpu_usage?.length || 1
        
        if (systemDelta > 0 && cpuDelta > 0) {
            const cpuPercent = ((cpuDelta / systemDelta) * actualCpuCount * 100).toFixed(2)
            return `${cpuPercent}%`
        }
        return '0.00%'
    } catch (error) {
        log.warn(`Error calculating CPU percentage: ${error.message}`)
        return 'N/A'
    }
}

const getContainerInstance = async appName => {
    try {
        const containers = await docker.listContainers({
            all: true,
            filters: JSON.stringify({
                name: [`/${appName}`],
            })
        })
        
        if (!containers || containers.length === 0) {
            throw new Error(`Container not found for app: ${appName}`)
        }
        
        const containerId = containers[0].Id
        
        return {
            containerId,
            containerInstance: docker.getContainer(containerId)
        }
    } catch (error) {
        log.error(`Failed to get container instance for app ${appName}: ${error.message}`)
        throw error
    }
}

const getContainerInfo = async appName => {
    try {
        const {containerId, containerInstance} = await getContainerInstance(appName)
        const inspectData = await containerInstance.inspect()
            
        const containerInfo = {
            id: containerId.substring(0, 12),
            names: inspectData.Name ? [inspectData.Name] : [inspectData.Name],
            image: inspectData.Image,
            status: inspectData.State.Status
        }
        
        if (inspectData.State && inspectData.State.Health) {
            containerInfo.health = {
                status: inspectData.State.Health.Status,
                failingStreak: inspectData.State.Health.FailingStreak,
                log: inspectData.State.Health.Log
            }
        }

        if (inspectData.State.Status === 'running') {
            try {
                const stats = await getContainerStats(containerId)
                containerInfo.stats = stats
                
                // TODO: get the number of connected clients
                // const clients = await getConnectedClients(containerId)
                // containerInfo.clients = clients
            } catch (error) {
                log.warn(`Failed to get extended container info: ${error.message}`)
            }
        } else {
            containerInfo.stats = {
                memoryUsage: 'N/A',
                memoryLimit: 'N/A',
                memoryPercent: 'N/A',
                cpuPercent: 'N/A'
            }
            // containerInfo.clients = {
            //     count: 0
            // }
        }
            
        return containerInfo
    } catch (error) {
        // If container not found, return null
        if (error.message.includes('Container not found')) {
            return null
        }
        throw error
    }
}

const restartContainer = async appName => {
    try {
        log.info(`Restarting container for app: ${appName}`)
        const {containerId, containerInstance} = await getContainerInstance(appName)
        
        await containerInstance.restart()
        
        log.info(`Container ${containerId.substring(0, 12)} restarted successfully`)
        return {success: true, containerId: containerId.substring(0, 12)}
    } catch (error) {
        log.error(`Failed to restart container for app ${appName}: ${error.message}`)
        throw error
    }
}

const getContainerLogs = async (appName, options = {}) => {
    try {
        const {lines = 50} = options
        
        try {
            const {containerInstance} = await getContainerInstance(appName)
            
            const logOptions = {
                stdout: true,
                stderr: true,
                tail: lines,
            }
            
            const containerLogs = await containerInstance.logs(logOptions)
            const logString = containerLogs.toString('utf8')
            
            const logs = logString
                .split('\n')
                .filter(line => line.trim())
                .map(line => {
                    // Remove Docker's header bytes (8 bytes at the beginning of each log line)
                    // and strip ANSI color codes
                    return line.substring(8).replace(/\\x1B\[[0-9;]*[mGK]/g, '')
                })
            
            return logs
        } catch (error) {
            if (error.message.includes('Container not found')) {
                return ['No container found for this app']
            }
            throw error
        }
    } catch (error) {
        log.error(`Failed to get container logs for app ${appName}: ${error.message}`)
        throw error
    }
}

export {
    buildAndRestart,
    getContainerInfo,
    getContainerLogs,
    isContainerRunning,
    pathExists,
    restartContainer,
    startContainer,
}
