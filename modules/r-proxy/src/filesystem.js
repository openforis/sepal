import {readdir, stat} from 'node:fs/promises'
import Path from 'node:path'

const isChildOf = (parent, dir) => {
    const relative = Path.relative(parent, dir)
    return relative && !relative.startsWith('..') && !Path.isAbsolute(relative)
}

const isFile = async path => {
    try {
        const requestStat = await stat(path)
        return requestStat.isFile()
    } catch (_error) {
        return false
    }
}

const getFiles = async path => {
    try {
        return await readdir(path)
    } catch (error) {
        if (error.code === 'ENOENT') {
            return []
        }
        throw error
    }
}

export {getFiles, isChildOf, isFile}
