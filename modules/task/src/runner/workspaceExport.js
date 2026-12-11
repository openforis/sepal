import {getLogger} from '#sepal/log'

import {downloadFiles} from './download.js'
import {followEEExport} from './eeExport.js'

const log = getLogger('workspace')

// noData is the marker the start reports the files carry, null for none; absent where gee reports nothing.
export const exportToWorkspace = async ({start, downloadDir, sepal, report, signal, sleep, fetchFn, localProcessing}) => {
    const {eeTaskId, destination, noData} = await start()
    try {
        await followEEExport({eeTaskId, sepal, report, signal, sleep})
        if (signal.aborted) {
            return {downloaded: false}
        }
        const downloadedPaths = await localProcessing.run(
            () => downloadFiles({destination, dir: downloadDir, sepal, report, signal, sleep, fetchFn}),
            signal
        )
        return signal.aborted ? {downloaded: false} : {downloaded: true, downloadedPaths, ...noData !== undefined && {noData}}
    } finally {
        await cleanup(destination, sepal)
    }
}

// Best-effort: a Drive folder left behind is the user's to remove, and bucket objects expire within a day.
const cleanup = async (destination, sepal) => {
    try {
        await sepal.gee('task/download/cleanup', {destination})
    } catch (error) {
        log.warn('Export files could not be removed', error)
    }
}
