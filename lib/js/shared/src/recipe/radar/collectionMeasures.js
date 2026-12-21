import {radarCollectionSensor} from '../collectionType.js'
import {ALOS_2, radarPolarisations, radarRatioBand, SENTINEL_1} from './sensors.js'

export const radarMeasures = sensor => {
    const [co, cross] = radarPolarisations(sensor)
    return [co, cross, radarRatioBand(co, cross), 'orbit']
}

// Classification runs before the ratio is computed.
export const radarClassifierBands = sensor => [...radarPolarisations(sensor), 'orbit']

export const SENTINEL_1_MEASURES = radarMeasures(SENTINEL_1)

export const RADAR_BACKSCATTER_SCALE = 100
export const RADAR_RATIO_SCALE = 1000

const alos2Ratio = radarRatioBand(...radarPolarisations(ALOS_2))

export const radarMeasureNoData = (dataSets, indicator) =>
    indicator === alos2Ratio && radarCollectionSensor(dataSets) === ALOS_2
        ? -(2 ** 31)
        : undefined
