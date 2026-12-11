import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'

import {lastValueFrom} from 'rxjs'

import {createVrt$, getNoData$, setBandNames$} from '#sepal/gdal'

import {exportToWorkspace} from '../workspaceExport.js'

export const imageSepalExport = async (params, {sepal, report, signal, sleep, localProcessing}) => {
    const {recipe, workspacePath, filenamePrefix, bands} = params.image
    const description = recipe.title || recipe.placeholder
    const downloadDir = workspacePath
        ? join(process.env.HOME, workspacePath)
        : join(process.env.HOME, 'downloads', description)
    await mkdir(downloadDir, {recursive: true})
    const {downloaded, downloadedPaths, noData} = await exportToWorkspace({
        start: () => sepal.startExport('task/export/image/sepal', params),
        downloadDir, sepal, report, signal, sleep, localProcessing
    })
    if (downloaded) {
        const vrtPath = join(downloadDir, `${filenamePrefix || description}.vrt`)
        const inputPaths = downloadedPaths.filter(path => path.endsWith('.tif')).sort()
        if (typeof noData === 'number') {
            await requireNoData(inputPaths, noData)
        }
        // gdalbuildvrt takes the files' NoData for the VRT, so the pixels no file covers read as missing too.
        await lastValueFrom(createVrt$({inputPaths, outputPath: vrtPath}), {defaultValue: null})
        await lastValueFrom(setBandNames$(vrtPath, bands.selection), {defaultValue: null})
    }
}

// Every band of every file carries the marker its export reported, before the VRT combines them: one that does not
// would have its missing pixels read as values.
const requireNoData = async (paths, noData) => {
    if (!paths.length) {
        return
    }
    const values = await lastValueFrom(getNoData$(paths))
    const mismatch = paths.find(path => values[path].some(value => value !== noData))
    if (mismatch) {
        const declared = values[mismatch].map(value => value ?? 'none').join(', ')
        throw new Error(`${mismatch} declares NoData ${declared}, not the ${noData} its export reported. No VRT was built.`)
    }
}
