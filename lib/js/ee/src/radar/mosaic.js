import _ from 'lodash'
import moment from 'moment'
import {map, of} from 'rxjs'

import {toGeometry$} from '#sepal/ee/aoi'
import ee from '#sepal/ee/ee'
import {toDateComposite, toTimeScan} from '#sepal/ee/radar/composite'
import {validateEEImage} from '#sepal/ee/validate'
import {ALOS_2, radarPolarisations} from '#sepal/recipe/radar/sensors'
import {HARMONIC_BAND_SUFFIXES, POINT_IN_TIME, radarMosaicBands, radarMosaicConfiguration, radarMosaicSensor} from '#sepal/recipe/type/radarMosaic'

import {compose} from '../functional.js'
import {createCollection} from './collection.js'
import {getVisParams} from './visParams.js'

const mosaic = (recipe, {selection: selectedBands = []} = {}) => {
    const model = recipe.model
    const sensor = radarMosaicSensor(model)
    const polarisations = radarPolarisations(sensor)
    // An operation naming no bands is given the public output, and builds nothing more: a point in time computes no
    // harmonics it would not return.
    const requestedBands = selectedBands.length > 0
        ? _.uniq(selectedBands)
        : radarMosaicBands(model).map(({name}) => name)
    const harmonicDependents = getHarmonicDependencies(requestedBands)
    const getImage$ = () => {
        const {startDate, endDate, targetDate} = getDates(model, sensor)
        return toGeometry$(model.aoi).pipe(
            map(geometry => {
                const collection = createCollection({
                    startDate,
                    endDate,
                    targetDate,
                    geometry,
                    harmonicDependents,
                    ...model.options,
                    sensor
                })

                const mosaic = compose(
                    collection,
                    toComposite(model, polarisations, sensor),
                    harmonicDependents.length && addHarmonics(collection)
                )

                const image = mosaic
                    .select(requestedBands)
                    .clip(geometry)
                    .set('speckleStatsCollection', collection.get('speckleStatsCollection'))

                return validateEEImage({
                    valid: collection.limit(1).size(),
                    image,
                    error: {
                        userMessage: {
                            message: 'All images have been filtered out. Update the recipe to ensure at least one image is included.',
                            key: 'process.mosaic.error.noImages'
                        },
                        statusCode: 400
                    }
                })
            })
        )
    }
    return {
        getImage$,
        // The declared output of the configuration, whatever a request selects: which harmonics are computed for it is
        // the image's concern.
        getBands$() {
            return of(radarMosaicBands(model).map(({name}) => name))
        },
        getVisParams$() {
            return of(getVisParams(selectedBands, harmonicDependents, polarisations))
        },
        getGeometry$() {
            return toGeometry$(model.aoi)
        }
    }
}

const getDates = (model, sensor) => {
    const {fromDate, toDate, targetDate} = model.dates
    const {outlierRemoval = 'NONE'} = model.options
    const dateFormat = 'YYYY-MM-DD'
    const alos2 = sensor === ALOS_2
    const days = alos2 ? 60 : outlierRemoval === 'NONE' ? 30 : 183
    // filterDate excludes its upper bound. Include the whole last day of the ALOS-2 window.
    const endOffset = alos2 ? days + 1 : days
    const startDate = targetDate && !fromDate
        ? moment(targetDate).add(-days, 'days').format(dateFormat)
        : fromDate
    const endDate = targetDate && !toDate
        ? moment(targetDate).add(endOffset, 'days').format(dateFormat)
        : toDate
    return {startDate, endDate, targetDate}
}

const toComposite = (model, polarisations, sensor) =>
    collection => radarMosaicConfiguration(model) === POINT_IN_TIME
        ? toDateComposite(collection, polarisations)
        : toTimeScan(collection, polarisations, sensor)

const addHarmonics = collection =>
    image => image.addBands(ee.Image(collection.get('harmonics')))

const getHarmonicDependencies = requestedBands => [
    ...new Set(requestedBands
        .filter(harmonicBand)
        .map(band => {
            return band.replace(`_${harmonicBand(band)}`, '')
        }))
]

const harmonicBand = band =>
    HARMONIC_BAND_SUFFIXES.find(suffix => band.endsWith(`_${suffix}`))

export default mosaic
