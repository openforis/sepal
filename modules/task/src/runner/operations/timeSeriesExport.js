import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'

import {lastValueFrom, tap} from 'rxjs'

import {ClientException} from '#sepal/exception'
import {getLogger} from '#sepal/log'
import {timeSeriesChunkNoData} from '#sepal/recipe/timeSeriesChunkNoData'
import {terminal$} from '#sepal/terminal'

import {chunkDateRanges} from '../dateRanges.js'
import {forEachInParallel} from '../parallel.js'
import {exportToWorkspace} from '../workspaceExport.js'
import {TimeSeriesStaging} from './timeSeriesStaging.js'

const log = getLogger('timeSeriesExport')

const CONCURRENT_CHUNKS = 3

// What each chunk asks gee to mark. A gee rolled back to an earlier release still marks optical chunks from
// opticalNoData, and signed 16-bit ones from int16NoData; the chunks it no longer marks then fail at stacking.
const NO_DATA_REQUEST = {opticalNoData: true, int16NoData: true, regressionNoData: true}

export const timeSeriesExport = async (params, {sepal, report, signal, sleep, localProcessing}) => {
    // Tasks saved before several indicators could be exported name a single indicator, and Run again replays them.
    const {description, image: {workspacePath, indicator, indicators = [indicator]}} = params
    const destination = workspacePath ? join(process.env.HOME, workspacePath) : join(process.env.HOME, 'downloads', description)
    await mkdir(destination, {recursive: true})
    const {tileIds, freshIndicators = []} = await sepal.gee('task/timeseries/tiles', params)
    await reserveFreshIndicators(destination, freshIndicators)
    const staging = await TimeSeriesStaging.create(destination)
    try {
        const planned = await exportTiles({params, indicators, tileIds, freshIndicators, staging}, {sepal, report, signal, sleep, localProcessing})
        if (!planned && !signal.aborted) {
            throw noImages()
        }
        const published = !signal.aborted && await staging.publish({indicators, tileCount: tileIds.length}, {signal, sleep})
        return {completed: published}
    } finally {
        await staging.remove()
    }
}

const reserveFreshIndicators = async (destination, freshIndicators) => {
    for (const indicator of freshIndicators) {
        try {
            await mkdir(join(destination, indicator))
        } catch (error) {
            if (error.code === 'EEXIST') {
                throw new Error(`Regression download destination ${join(destination, indicator)} already exists. Choose a fresh destination; existing downloads will not be combined or removed.`, {cause: error})
            }
            throw error
        }
    }
}

// Whether any tile had a date range to export.
const exportTiles = async ({params, indicators, tileIds, freshIndicators, staging}, {sepal, report, signal, sleep, localProcessing}) => {
    const {image: {recipe, additionalOutputs}} = params
    const totalTiles = tileIds.length
    let planned = false
    for (const [tileIndex, tileId] of tileIds.entries()) {
        if (signal.aborted) {
            return planned
        }
        const {dateRanges} = await sepal.gee('task/timeseries/chunks', {...params, tileId, dateRanges: chunkDateRanges(recipe.model.dates)})
        planned ||= dateRanges.length > 0
        for (const indicator of indicators) {
            if (signal.aborted) {
                return planned
            }
            let chunks = 0
            const tileProgress = () => report(progress({tileIndex, totalTiles, chunks, totalChunks: dateRanges.length}))
            tileProgress()
            // Each indicator's folder has the layout of a single-indicator export, so tools reading those still work.
            const indicatorDir = staging.path(indicator, `${tileIndex}`)
            const reported = []
            await forEachInParallel(dateRanges, CONCURRENT_CHUNKS, signal, async ({startDate, endDate}, chunkSignal) => {
                const {noData} = await exportToWorkspace({
                    start: () => sepal.startExport('task/export/timeseries/chunk', {...params, image: {...params.image, indicator}, tileId, tileIndex, startDate, endDate, regressionDestinationChecked: freshIndicators.includes(indicator), ...NO_DATA_REQUEST}),
                    downloadDir: join(indicatorDir, `chunk-${startDate}_${endDate}`),
                    sepal, report: () => {}, signal: chunkSignal, sleep, localProcessing
                })
                reported.push(noData)
                chunks++
                tileProgress()
            })
            if (dateRanges.length && !signal.aborted) {
                // One sits folder per tile: chip names repeat across tiles, and they name the sits files.
                const sits = additionalOutputs?.includes('SITS')
                    ? ['--band', indicator, '--sits-dir', staging.path('sits', `${tileIndex}`)]
                    : []
                const noData = stackNoData({reported, recipe, indicator, tileIndex})
                await localProcessing.run(() => stack([
                    indicatorDir, ...sits,
                    ...(freshIndicators.includes(indicator) ? ['--require-floating-point'] : []),
                    // Joined to its flag: Python before 3.14 takes a value such as -1e+39 for an option.
                    ...(noData === null ? [] : [`--expected-nodata=${noData}`])
                ]), signal)
            }
        }
    }
    return planned
}

// The marker every chunk of a stack reports its files carry; for a chunk gee reports none of, as earlier releases did,
// the one this runner asks for (timeSeriesChunkNoData). Chunks written in different encodings, as when gee is
// redeployed or rolled back during the run, are refused before anything is stacked.
const stackNoData = ({reported, recipe, indicator, tileIndex}) => {
    const requested = timeSeriesChunkNoData({dataSets: recipe.model.sources?.dataSets, indicator, ...NO_DATA_REQUEST}) ?? null
    const markers = [...new Set(reported.map(noData => noData === undefined ? requested : noData))]
    if (markers.length > 1) {
        const described = markers.map(marker => marker ?? 'none').join(', ')
        throw new Error(`The ${indicator} chunks of tile ${tileIndex + 1} were exported with different NoData markers (${described}). Start the download again.`)
    }
    return markers[0]
}

// The message a recipe collection holding no scenes fails with.
const noImages = () => new ClientException('No tile has a date range with imagery', {
    userMessage: {
        message: 'All images have been filtered out. Update the recipe to ensure at least one image is included.',
        key: 'process.mosaic.error.noImages'
    }
})

const stack = args =>
    lastValueFrom(
        terminal$('sepal-stack-time-series', args, {shell: false}).pipe(
            tap(({stream, value}) => {
                if (value) {
                    stream === 'stdout' ? log.info(value) : log.warn(value)
                }
            })
        ),
        {defaultValue: null}
    )

const progress = ({tileIndex, totalTiles, chunks, totalChunks}) => {
    const currentTilePercent = totalChunks ? Math.round(100 * chunks / totalChunks) : 0
    const currentTile = tileIndex + 1
    return currentTilePercent < 100
        ? {
            defaultMessage: `Exported ${currentTilePercent}% of tile ${currentTile} out of ${totalTiles}.`,
            messageKey: 'tasks.retrieve.time_series_to_sepal.progress',
            messageArgs: {currentTilePercent, currentTile, totalTiles}
        }
        : {
            defaultMessage: `Assembling tile ${currentTile} out of ${totalTiles}...`,
            messageKey: 'tasks.retrieve.time_series_to_sepal.assembling',
            messageArgs: {currentTile, totalTiles}
        }
}
