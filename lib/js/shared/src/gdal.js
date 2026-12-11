import _ from 'lodash'
import {catchError, defer, filter, map, tap, throwError, toArray} from 'rxjs'

import {getLogger} from '#sepal/log'
import {dirName} from '#sepal/path'
import {swallow} from '#sepal/rxjs'
import {terminal$} from '#sepal/terminal'

const __dirname = dirName(import.meta.url)
const log = getLogger('gdal')

const createVrt$ = ({inputPaths, outputPath, args = []}) => defer(() => {
    const inputPathList = _.isArray(inputPaths) ? inputPaths : [inputPaths]
    return execute$(
        'gdalbuildvrt',
        'create VRT',
        [outputPath, ...args, ...inputPathList]
    ).pipe(swallow())
})

const getBandNames$ = path => defer(() => {
    return execute$(
        'python3',
        'get band names',
        [`${__dirname}/gdal/get_band_names.py`, path]
    ).pipe(
        filter(({stream}) => stream === 'stdout'),
        map(({value}) => JSON.parse(value))
    )
})

// Each path's NoData value per band (gdal/get_nodata.py).
const getNoData$ = paths => defer(() =>
    execute$(
        'python3',
        'get NoData',
        [`${__dirname}/gdal/get_nodata.py`, ...paths]
    ).pipe(
        filter(({stream}) => stream === 'stdout'),
        map(({value}) => value),
        toArray(),
        map(output => JSON.parse(output.join('')))
    )
)

const setBandNames$ = (path, bandNames) => defer(() =>
    execute$(
        'python3',
        'set band names',
        [`${__dirname}/gdal/set_band_names.py`, path, ...bandNames]
    ).pipe(swallow())
)

const execute$ = (command, description, args = []) => {
    return terminal$(command, args, {shell: false}).pipe(
        tap(({exitCode, stream, value}) => {
            if (exitCode)
                log.debug(msg(`Exit code ${exitCode}`))
            else if (stream === 'stdout')
                log.debug(msg(`stdout\n${value}`))
            else if (stream === 'stderr')
                log.warn(msg(`stderr\n${value}`))
        }),
        catchError(error => {
            log.error(msg(error))
            return throwError(() => new Error(`Failed to ${description}.`))
        })
    )
}

const msg = message => `GDAL: ${message}`

export {createVrt$, getBandNames$, getNoData$, setBandNames$}
