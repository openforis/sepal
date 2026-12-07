import os from 'node:os'

import _ from 'lodash'

import {ENV_FILE} from './config.js'
import {exec} from './exec.js'
import {modulePath} from './utils.js'

// As on deployed hosts, no container may take more than half the host's memory
const CONTAINER_MEMORY_LIMIT = `${Math.floor(os.totalmem() / 2 / 1024 / 1024)}m`

export const compose = async ({module, command, args, env, noOverride, enableStdIn, showStdOut, showStdErr}) =>
    await exec({
        command: 'docker',
        args: [
            'compose',
            `--env-file=${ENV_FILE}`,
            ..._.map(noOverride ? ['docker-compose.yml'] : undefined, file => `--file=${file}`),
            command,
            ..._.compact(args)
        ],
        cwd: modulePath(module),
        env: {CONTAINER_MEMORY_LIMIT, ...(env || process.env)},
        enableStdIn,
        showStdOut,
        showStdErr
    })
