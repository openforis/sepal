import {collectionType, OPTICAL} from './collectionType.js'
import {radarMeasureNoData} from './radar/collectionMeasures.js'

// Below the signed 16-bit range optical observations are stored in, so no observation or median of them takes it.
export const OPTICAL_NO_DATA = -32769

// The GeoTIFF NoData marker gee fills a time-series download chunk's missing pixels with, and the task runner then
// requires of every chunk it stacks. Undefined leaves missing pixels as Earth Engine writes them, with no marker, and
// the stacker falls back to 0. Optical chunks carry the marker only when the runner asks (opticalNoData), so a run
// started by an earlier release keeps one encoding while gee is redeployed. Optical regression is floating point and
// keeps its encoding.
export const timeSeriesChunkNoData = ({dataSets, indicator, opticalNoData = false}) =>
    radarMeasureNoData(dataSets, indicator)
        ?? (opticalNoData && collectionType(dataSets) === OPTICAL && indicator !== 'regression' ? OPTICAL_NO_DATA : undefined)
