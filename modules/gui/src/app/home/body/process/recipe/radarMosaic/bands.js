import {IMAGE_OUTPUT} from '#sepal/recipe/output/product'
import {radarPolarisations, radarRatioBand} from '#sepal/recipe/radar/sensors'
import {POINT_IN_TIME, radarMosaicBands, radarMosaicConfiguration, radarMosaicSensor} from '#sepal/recipe/type/radarMosaic'

const typeFloat = {precision: 'float'}
const typeInt = {precision: 'int'}

const BAND_TYPES = {
    orbit: typeInt,
    dayOfYear: {precision: 'int', min: 0, max: 366},
    daysFromTarget: {precision: 'int', min: 0, max: 183}
}

// How a radar band is shown; which bands exist is the declaration's to say.
export const radarBandPresentation = name =>
    ({dataType: BAND_TYPES[name] || typeFloat})

// A table of the given declared bands, presented, for a product that shows a radar mosaic.
export const radarBandTable = bands =>
    Object.fromEntries(bands.map(({name}) => [name, radarBandPresentation(name)]))

export const bandPresentation = (recipe, {name} = {}) =>
    name === IMAGE_OUTPUT ? radarBandTable(radarMosaicBands(recipe.model)) : {}

// The groups Retrieve offers each configuration's bands in.
const bandGroups = model => {
    const polarisations = radarPolarisations(radarMosaicSensor(model))
    const [co, cross] = polarisations
    const groupsFor = suffixes => polarisations.map(band => suffixes.map(suffix => `${band}_${suffix}`))
    return radarMosaicConfiguration(model) === POINT_IN_TIME
        ? [[co, cross, radarRatioBand(co, cross)], ['orbit', 'dayOfYear', 'daysFromTarget']]
        : [
            ...groupsFor(['min', 'mean', 'med', 'max', 'std', 'cv']),
            [radarRatioBand(`${co}_med`, `${cross}_med`), 'NDCV'],
            ...groupsFor(['const', 't', 'phase', 'amp', 'res']),
            ['orbit']
        ]
}

export const groupedBandPresentation = recipe =>
    bandGroups(recipe.model)
        .map(group => group.map(band => ({value: band, label: band, ...radarBandPresentation(band)})))
