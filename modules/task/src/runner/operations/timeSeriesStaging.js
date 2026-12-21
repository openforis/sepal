import {lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir} from 'node:fs/promises'
import {basename, dirname, join, relative, resolve, sep} from 'node:path'
import {setTimeout} from 'node:timers/promises'

import {getLogger} from '#sepal/log'

const log = getLogger('timeSeriesStaging')

const LOCK_POLL_MS = 1000
const STALE_LOCK_MS = 60 * 1000

const sleepUnlessAborted = (ms, signal) => setTimeout(ms, undefined, {signal}).catch(() => {})

// A run downloads and stacks into a private directory inside the destination that mirrors the export's layout, so the
// relative paths in its VRTs still hold once its folders are renamed into place. Nothing in the destination changes
// until the whole export is staged: a failed or canceled run leaves the previous export as it was, and runs
// overlapping on one destination never stack each other's chunks.
export class TimeSeriesStaging {
    #destination
    #dir

    static async create(destination) {
        return new TimeSeriesStaging(destination, await mkdtemp(join(destination, '.time-series-staging-')))
    }

    constructor(destination, dir) {
        this.#destination = destination
        this.#dir = dir
    }

    path(...segments) {
        return join(this.#dir, ...segments)
    }

    // Replaces the export's folders by the staged ones, or by nothing when none was staged, and tells whether it did.
    // One run publishes to a destination at a time. Replaced folders are kept, in the export's layout, in a
    // replaced-<time>- backup folder of the destination, since users may have added files to them. A cancellation
    // before the last folder is in place moves every folder back.
    async publish({indicators, tileCount}, {signal, sleep = sleepUnlessAborted}) {
        const lock = await this.#lock({signal, sleep})
        if (!lock) {
            return false
        }
        try {
            return await this.#replace(await this.#replacedFolders({indicators, tileCount}), signal)
        } finally {
            await rmdir(lock).catch(error =>
                log.error(`Cannot remove the publication lock ${lock}. Remove it before exporting to ${this.#destination} again.`, error)
            )
        }
    }

    // Everything in the staging directory is this run's: replaced folders go to the backup, never here. Whether the
    // export was published does not depend on it, so a staging directory left behind is only logged.
    async remove() {
        await rm(this.#dir, {recursive: true, force: true}).catch(error =>
            log.error(`Cannot remove the staging folder ${this.#dir}`, error)
        )
    }

    async #lock({signal, sleep}) {
        const lock = join(this.#destination, '.time-series-publishing')
        while (!signal.aborted) {
            try {
                await mkdir(lock)
                return lock
            } catch (error) {
                if (error.code !== 'EEXIST') {
                    throw error
                }
            }
            // Publishing only renames folders, so a lock held this long was left by a run that stopped while publishing.
            if (Date.now() - await lockedSince(lock) > STALE_LOCK_MS) {
                throw new Error(`Another export started publishing to ${this.#destination} over a minute ago and has not finished. If no export to this folder is running, remove ${lock} and run the export again.`)
            }
            await sleep(LOCK_POLL_MS, signal)
        }
        return null
    }

    // Every tile of the run's indicators and every sits folder, including tiles without imagery and earlier tiles
    // beyond the run's: an earlier run's folder there would otherwise stay. A sits folder reads its indicators'
    // stacks, so those go to the backup with it, even of indicators the run does not export, and it stays readable.
    async #replacedFolders({indicators, tileCount}) {
        const tiles = [...Array(tileCount).keys()]
        const earlierTiles = async parent => (await tilesIn(join(this.#destination, parent))).filter(tile => tile >= tileCount)
        const indicatorFolders = await Promise.all(indicators.map(async indicator =>
            [...tiles, ...await earlierTiles(indicator)].map(tile => join(indicator, `${tile}`))
        ))
        const sitsTiles = [...tiles, ...await earlierTiles('sits')]
        const readBySits = await Promise.all(sitsTiles.map(tile => this.#indicatorFoldersReadBySits(tile)))
        return [...new Set([
            ...indicatorFolders.flat(),
            ...readBySits.flat(),
            ...sitsTiles.map(tile => join('sits', `${tile}`))
        ])]
    }

    async #indicatorFoldersReadBySits(tile) {
        const sitsDir = join(this.#destination, 'sits', `${tile}`)
        const files = (await entriesOf(sitsDir)).filter(({name}) => SITS_FILE.test(name)).map(({name}) => join(sitsDir, name))
        const filesPerBand = Map.groupBy(files, file => basename(file).match(SITS_FILE)[1])
        const folders = await Promise.all([...filesPerBand.values()].map(bandFiles => this.#indicatorFoldersReadByBand(bandFiles, tile)))
        return folders.flat()
    }

    // Every file of a band reads the same indicator folder, so one readable file names it. A damaged file names
    // nothing, and the next is tried.
    async #indicatorFoldersReadByBand(files, tile) {
        for (const file of files) {
            const folders = (await sourcesOf(file))
                .map(source => relative(this.#destination, source).split(sep))
                .filter(([indicator, sourceTile, ...rest]) => indicator !== '..' && indicator !== 'sits' && sourceTile === `${tile}` && rest.length)
                .map(([indicator]) => join(indicator, `${tile}`))
            if (folders.length) {
                return folders
            }
        }
        return []
    }

    async #replace(folders, signal) {
        const moves = []
        let backup = null
        try {
            for (const folder of folders) {
                if (signal.aborted) {
                    break
                }
                const target = join(this.#destination, folder)
                if (await exists(target)) {
                    backup ??= await mkdtemp(join(this.#destination, `replaced-${timestamp()}-`))
                    await move(target, join(backup, folder), moves)
                }
                if (await exists(this.path(folder))) {
                    await move(this.path(folder), target, moves)
                }
            }
        } catch (error) {
            await this.#moveBack(moves, backup, error)
            throw error
        }
        if (signal.aborted) {
            await this.#moveBack(moves, backup)
            return false
        }
        if (backup) {
            log.info(`Replaced folders of ${this.#destination} are kept in ${backup}`)
        }
        return true
    }

    async #moveBack(moves, backup, cause) {
        const stranded = await restore(moves, backup)
        if (stranded.length) {
            throw new Error(`Publishing to ${this.#destination} stopped, and these folders could not be moved back: ${stranded.join(', ')}`, {cause})
        }
    }
}

const move = async (from, to, moves) => {
    await mkdir(dirname(to), {recursive: true})
    await rename(from, to)
    moves.push({from, to})
}

const restore = async (moves, backup) => {
    const stranded = []
    for (const {from, to} of moves.reverse()) {
        try {
            await rename(to, from)
        } catch (error) {
            log.error(`Cannot move ${to} back to ${from}`, error)
            stranded.push(to)
        }
    }
    if (backup && !stranded.length) {
        // Every folder moved back, so the backup holds only the empty folders made for them.
        await rm(backup, {recursive: true, force: true})
    }
    return stranded
}

// SEPAL_<chip>_<band>_<date>.vrt; chips and dates hold no underscore.
const SITS_FILE = /^SEPAL_[^_]+_(.+)_[^_]+\.vrt$/

const tilesIn = async dir =>
    (await entriesOf(dir))
        .filter(entry => entry.isDirectory() && /^\d+$/.test(entry.name))
        .map(({name}) => Number(name))

const entriesOf = dir =>
    readdir(dir, {withFileTypes: true}).catch(error => {
        if (['ENOENT', 'ENOTDIR'].includes(error.code)) {
            return []
        }
        throw error
    })

const sourcesOf = async vrt => {
    const xml = await readFile(vrt, 'utf8')
    return [...xml.matchAll(/<SourceFilename([^>]*)>([^<]*)<\/SourceFilename>/g)].map(([, attributes, text]) =>
        /relativeToVRT="1"/.test(attributes) ? resolve(dirname(vrt), unescapeXml(text)) : resolve(unescapeXml(text))
    )
}

const unescapeXml = text =>
    text.replace(/&(lt|gt|quot|apos|amp);/g, (_entity, name) => ({lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&'})[name])

const exists = path =>
    lstat(path).then(() => true, error => {
        if (error.code === 'ENOENT') {
            return false
        }
        throw error
    })

const lockedSince = lock =>
    lstat(lock).then(({mtimeMs}) => mtimeMs, () => Date.now())

const timestamp = () => new Date().toISOString().replace(/[-:]|\.\d+/g, '')
