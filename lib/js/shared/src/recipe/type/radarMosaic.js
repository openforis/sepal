import {defineRecipeType} from '../defineRecipeType.js'
import {imageOutputProvider} from '../output/provider.js'
import {IMAGE_OUTPUT, REFERENCE} from '../output/readiness.js'
import {RADAR_SENSORS, radarPolarisations, radarRatioBand, SENTINEL_1} from '../radar/sensors.js'
import {AOI, fromAoi} from '../source/aoi.js'

export const radarMosaicSensor = model => model?.sources?.sensor ?? SENTINEL_1

export const POINT_IN_TIME = 'POINT_IN_TIME'
export const TIME_SCAN = 'TIME_SCAN'

// Which composite a configuration builds: any target date makes it a point in time, whatever other dates it states,
// and anything else is a time scan. This is the branch execution takes, and it validates no date: a recipe stating
// none is described as a time scan and fails when run.
export const radarMosaicConfiguration = model =>
    model?.dates?.targetDate ? POINT_IN_TIME : TIME_SCAN

// The statistics a time scan reduces the collection to, which the composite selects by.
export const timeScanStatistics = ([co, cross]) => [
    ...[co, cross].flatMap(band => ['min', 'max', 'mean', 'std', 'med'].map(statistic => `${band}_${statistic}`)),
    radarRatioBand(`${co}_med`, `${cross}_med`), `${co}_cv`, `${cross}_cv`, 'NDCV', 'orbit'
]

// What a harmonic fit composes for one polarisation, in the order it adds them, which the fit selects by: phase,
// amplitude, residuals, the intercept and the slope per year.
export const HARMONIC_BAND_SUFFIXES = ['phase', 'amp', 'res', 'const', 't']

export const harmonicBands = polarisation =>
    HARMONIC_BAND_SUFFIXES.map(suffix => `${polarisation}_${suffix}`)

// The public output of each configuration, in the order execution builds it, all scalar and without encoding. A point
// in time is the observation closest to its target date: backscatter, their ratio, and the orbit and date it came
// from. A time scan is the period's statistics, then each polarisation's harmonic fit; which harmonics are computed
// for a request is execution's concern, and the output holds them all. Bands used only to construct these - angle,
// quality, unixTimeDays, the per-image harmonic terms - are not part of it.
//
// Coarser pyramid levels average the measurements, keep the most common orbit, and sample dates and phases, which no
// average of neighbours holds: a mean of two days or two angles either side of a wrap is neither.
const mosaicBands = ([co, cross]) => ({
    [POINT_IN_TIME]: [
        scalar(co, 'mean'),
        scalar(cross, 'mean'),
        scalar(radarRatioBand(co, cross), 'mean'),
        scalar('orbit', 'mode'),
        scalar('dayOfYear', 'sample'),
        scalar('daysFromTarget', 'sample')
    ],
    [TIME_SCAN]: [
        ...timeScanStatistics([co, cross]).map(name => scalar(name, name === 'orbit' ? 'mode' : 'mean')),
        ...[co, cross].flatMap(harmonicBands).map(name => scalar(name, name.endsWith('_phase') ? 'sample' : 'mean'))
    ]
})

const bandsBySensor = new Map(RADAR_SENSORS.map(sensor => [sensor, mosaicBands(radarPolarisations(sensor))]))

// Delegated products from other recipes use the Sentinel-1 contract.
export const RADAR_MOSAIC_BANDS = bandsBySensor.get(SENTINEL_1)

export const radarMosaicBands = model => {
    const sensor = radarMosaicSensor(model)
    const bands = bandsBySensor.get(sensor)
    if (!bands) {
        throw new Error(`Unsupported radar sensor: ${sensor}`)
    }
    return bands[radarMosaicConfiguration(model)]
}

export default defineRecipeType({
    type: 'RADAR_MOSAIC',
    directSources: model => fromAoi({model, keys: ['aoi']}),
    executionNeeds: {[IMAGE_OUTPUT]: {[AOI]: REFERENCE}},
    imageOutput: imageOutputProvider({
        describe: ({recipe}) => ({bands: radarMosaicBands(recipe.model), evidence: []})
    })
})

function scalar(name, pyramidingPolicy) {
    return {name, dataType: {arrayDimensions: 0}, pyramidingPolicy}
}
