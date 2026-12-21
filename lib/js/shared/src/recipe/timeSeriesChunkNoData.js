import {collectionType, OPTICAL} from './collectionType.js'
import {radarMeasureNoData} from './radar/collectionMeasures.js'

// Below the signed 16-bit range collections store observations in (lib/js/ee/src/timeSeries/collection.js), so no
// observation or median of them takes it.
export const INT16_NO_DATA = -32769

// The GeoTIFF NoData marker gee fills a time-series download chunk's missing pixels with, and the task runner then
// requires of every chunk it stacks. Undefined leaves missing pixels as Earth Engine writes them, with no marker, and
// the stacker falls back to 0. The wide ALOS-2 ratio always carries its own marker. Indicators stored as signed 16-bit
// integers carry INT16_NO_DATA only when the runner asks: int16NoData for all of them, or opticalNoData, as the
// previous release's runner asks, for optical ones alone. A run thereby keeps one encoding while gee is redeployed.
// Regression is floating point and keeps its encoding.
export const timeSeriesChunkNoData = ({dataSets, indicator, opticalNoData = false, int16NoData = false}) =>
    radarMeasureNoData(dataSets, indicator)
        ?? (indicator !== 'regression' && (int16NoData || opticalNoData && collectionType(dataSets) === OPTICAL) ? INT16_NO_DATA : undefined)
