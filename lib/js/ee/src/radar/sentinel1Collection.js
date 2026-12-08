import ee from '#sepal/ee/ee'
import {RADAR_COLLECTIONS} from '#sepal/recipe/radar/collectionDates'
import {radarPolarisations, SENTINEL_1} from '#sepal/recipe/radar/sensors'

export const sentinel1Collection = ({geometry, orbits, bandNames}) =>
    ee.ImageCollection(RADAR_COLLECTIONS[SENTINEL_1])
        .filter(ee.Filter.and(
            ee.Filter.bounds(geometry),
            ee.Filter.eq('instrumentMode', 'IW'),
            ...bandNames.map(band => ee.Filter.listContains('transmitterReceiverPolarisation', band)),
            orbits.length > 1
                ? ee.Filter.or(
                    ee.Filter.eq('orbitProperties_pass', orbits[0]),
                    ee.Filter.eq('orbitProperties_pass', orbits[1])
                )
                : ee.Filter.eq('orbitProperties_pass', orbits[0])
        ))

export const hasSentinel1Imagery = ({geometry, startDate, endDate, orbits}) =>
    sentinel1Collection({geometry, orbits, bandNames: radarPolarisations(SENTINEL_1)})
        .filterDate(startDate, endDate)
        .isEmpty()
        .not()
