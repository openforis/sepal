import {bitwiseExtract} from '#sepal/ee/bitwiseExtract'
import ee from '#sepal/ee/ee'
import {RADAR_COLLECTIONS} from '#sepal/recipe/radar/collectionDates'
import {ALOS_2} from '#sepal/recipe/radar/sensors'

const passDirections = {ASCENDING: 'Ascending', DESCENDING: 'Descending'}

export const alos2Collection = ({geometry, orbits, bandNames}) =>
    ee.ImageCollection(RADAR_COLLECTIONS[ALOS_2])
        .filterBounds(geometry)
        .filter(ee.Filter.inList('PassDirection', orbits.map(orbit => passDirections[orbit])))
        .filter(ee.Filter.and(...bandNames.map(band => ee.Filter.listContains('Polarizations', band))))
        .map(image => {
            const quality = bitwiseExtract(image.select('MSK'), 0, 2)
            // Convert the terrain-flattened DNs to linear power so the speckle filters get the same units as Sentinel-1.
            const gamma0 = image.select(bandNames).pow(2).multiply(ee.Number(10).pow(-8.3))
            return image
                .addBands(gamma0, null, true)
                .updateMask(quality.eq(1).or(quality.eq(4)))
                .set({
                    orbitProperties_pass: ee.Algorithms.If(
                        image.getString('PassDirection').compareTo(passDirections.ASCENDING).eq(0), 'ASCENDING', 'DESCENDING'),
                    relativeOrbitNumber_start: image.getNumber('RSP_Path_Number')
                })
        })
