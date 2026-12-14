import {concat, defer, last, map, of, switchMap} from 'rxjs'

import ee from '#sepal/ee/ee'
import {isServiceAccount} from '#sepal/ee/eeContext'

import {exportFolderName, prepareDestination$} from '../storage/destination.js'
import {prepareGeoTiff} from './geoTiff.js'

// Earth Engine writes into a folder of that name anywhere in the user's Drive; SEPAL creates it in its own tree
// first so the export lands there.
export const startImageToDriveExport$ = ({
    image, folder: requestedFolder, description, filenamePrefix, dimensions, region, scale, crs, crsTransform, maxPixels = 1e13,
    shardSize, fileDimensions, skipEmptyTiles, fileFormat, bandTypes
}, {sepalUser}) => defer(() => {
    if (isServiceAccount()) {
        return of({eeTaskId: null})
    }
    // Earth Engine finds the Drive folder by name, so both are given the same one.
    const folder = exportFolderName(requestedFolder)
    const file = prepareGeoTiff({image, region, bandTypes, fileFormat})
    return formatRegion$(file.region).pipe(
        switchMap(exportRegion => {
            const serverConfig = ee.batch.Export.convertToServerParams(
                {
                    image: file.image, description, folder, fileNamePrefix: filenamePrefix?.trim() || description, dimensions,
                    region: exportRegion, scale, crs, crsTransform: crsTransform || undefined, maxPixels, shardSize, fileDimensions,
                    skipEmptyTiles, fileFormat: file.fileFormat, formatOptions: file.formatOptions
                },
                ee.data.ExportDestination.DRIVE,
                ee.data.ExportType.IMAGE
            )
            return concat(
                prepareDestination$({folder}, {sepalUser, auth: {type: 'user'}}),
                ee.startImageExport$(ee.batch.ExportTask.create(serverConfig), `export to Drive (${description})`)
            ).pipe(last())
        }),
        map(eeTaskId => ({eeTaskId}))
    )
})

const formatRegion$ = region =>
    ee.getInfo$(region.bounds(1), 'format region for export').pipe(
        map(geometry => ee.Geometry(geometry))
    )
