import {ALOS_2, RADAR_SENSORS} from './radar/sensors.js'

// Which collection a `sources` submodel describes.
//
// One decision, shared by the code that BUILDS the collection (lib/js/ee/src/timeSeries/collection.js) and by
// the code that declares what that collection depends on. Duplicating the conditions would let the two drift,
// and the drift would be silent: a dependency graph would claim sources execution never reads, or miss ones
// it does.
//
// The branch is derived from `sources.dataSets`, not from the persisted `sources.dataSetType`. That is what
// execution does, and a persisted type field can disagree with the data sets actually selected.
//
// Planet is the fallback where neither a single radar sensor nor an optical data-set key is selected.
//
// Missing or empty data sets are tolerated for DEPENDENCY EXTRACTION, which must be able to describe a
// half-written recipe without throwing. That tolerance says nothing about whether the recipe can run: this
// classifier does not validate the resulting collection, and planetImages will still fail on a model with no
// data sets when it reads them. Answering "which sources would be read" is not the same as answering
// "would this execute".

export const RADAR = 'RADAR'
export const OPTICAL = 'OPTICAL'
export const PLANET = 'PLANET'
export const INVALID_RADAR_DATA_SETS = 'INVALID_RADAR_DATA_SETS'

const OPTICAL_DATA_SETS = ['LANDSAT', 'SENTINEL_2']

export const radarCollectionSensor = dataSets => {
    const selected = Object.values(dataSets || {}).flat()
    return selected.length === 1 && RADAR_SENSORS.includes(selected[0]) ? selected[0] : undefined
}

// Collection-backed fits need one radar sensor. An explicit opt-in permits ALOS-2.
export const radarDataSetIssue = (dataSets, {allowAlos2 = false} = {}) => {
    const selected = Object.values(dataSets || {}).flat()
    if (!selected.some(dataSet => RADAR_SENSORS.includes(dataSet))) {
        return null
    }
    if (selected.length !== 1) {
        return {code: INVALID_RADAR_DATA_SETS, mixed: true}
    }
    return selected[0] === ALOS_2 && !allowAlos2
        ? {code: INVALID_RADAR_DATA_SETS, sensor: ALOS_2}
        : null
}

const isOptical = dataSets =>
    Object.keys(dataSets).some(dataSet => OPTICAL_DATA_SETS.includes(dataSet))

export const collectionType = dataSets => {
    const selected = dataSets || {}
    if (radarCollectionSensor(selected)) {
        return RADAR
    }
    return isOptical(selected) ? OPTICAL : PLANET
}

// Which Planet collection is configured, as planetImages reads it: the first selected data set. Meaningful
// only where collectionType answers PLANET.
export const planetSource = dataSets => Object.values(dataSets || {}).flat()[0]
