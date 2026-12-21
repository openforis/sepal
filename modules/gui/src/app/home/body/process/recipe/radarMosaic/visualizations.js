import {RADAR_SENSORS, radarPolarisations, radarRatioBand, SENTINEL_1} from '#sepal/recipe/radar/sensors'
import {POINT_IN_TIME, radarMosaicConfiguration, radarMosaicSensor, TIME_SCAN} from '#sepal/recipe/type/radarMosaic'
import {normalize} from '~/app/home/map/visParams/visParams'
import {msg} from '~/translate'

// The presets of each configuration: its band combinations and, for a point in time, its date metadata.
export const getPreSetVisualizations = recipe =>
    configurationVisualizations(radarMosaicConfiguration(recipe.model), radarMosaicSensor(recipe.model))

export const visualizationOptions = recipe =>
    configurationOptions(radarMosaicConfiguration(recipe.model), radarMosaicSensor(recipe.model))

// A point-in-time composite another recipe draws around a date of its own - BAYTS' first and last radar
// observations - and the templates CCDC takes for its radar measures.
export const pointInTimeVisualizations = sensor =>
    configurationVisualizations(POINT_IN_TIME, sensor)

export const pointInTimeOptions = () =>
    configurationOptions(POINT_IN_TIME)

const configurationVisualizations = (configuration, sensor = SENTINEL_1) => {
    const presets = sensorPresets.get(sensor)
    return configuration === TIME_SCAN
        ? presets.TIME_SCAN
        : [...presets.POINT_IN_TIME, ...presets.METADATA]
}

const configurationOptions = (configuration, sensor = SENTINEL_1) => {
    const presets = sensorPresets.get(sensor)
    const visParamsToOption = visParams => ({
        value: visParams.bands.join(','),
        label: visParams.bands.join(', '),
        visParams
    })
    const bandCombinationOptions = {
        label: msg('process.mosaic.bands.combinations'),
        options: presets[configuration].map(visParamsToOption),
    }
    const metadataOptions = {
        label: msg('process.mosaic.bands.metadata'),
        options: presets.METADATA.map(visParamsToOption)
    }
    return configuration === TIME_SCAN
        ? [bandCombinationOptions]
        : [bandCombinationOptions, metadataOptions]
}

const presetsFor = ([co, cross]) => ({
    POINT_IN_TIME: [
        normalize({
            type: 'rgb',
            bands: [co, cross, radarRatioBand(co, cross)],
            min: [-20, -25, 3],
            max: [0, -5, 14]
        })
    ],
    TIME_SCAN: [
        normalize({
            type: 'rgb',
            bands: [`${co}_max`, `${cross}_min`, 'NDCV'],
            min: [-17, -25, -1],
            max: [10, 2, 1]
        }),
        normalize({
            type: 'rgb',
            bands: [`${co}_med`, `${cross}_med`, `${co}_std`],
            min: [-20, -25, 0],
            max: [0, -5, 5]
        }),
        normalize({
            type: 'rgb',
            bands: [`${co}_med`, `${cross}_med`, radarRatioBand(`${co}_med`, `${cross}_med`)],
            min: [-20, -25, 3],
            max: [0, -5, 14]
        }),
        normalize({
            type: 'rgb',
            bands: [`${co}_max`, `${co}_min`, `${co}_std`],
            min: [-17, -25, 0],
            max: [10, 2, 5]
        }),
        normalize({
            type: 'rgb',
            bands: [`${co}_min`, `${cross}_min`, `${co}_std`],
            min: [-25, -34, 0],
            max: [0, -5, 5]
        }),
        ...[co, cross].map(band => normalize({
            type: 'hsv',
            bands: [`${band}_phase`, `${band}_amp`, `${band}_res`],
            min: [-3.14, 0.5, 0.35],
            max: [3.14, 5, 5],
            inverted: [false, false, true]
        })),
    ],
    METADATA: [
        normalize({
            type: 'continuous',
            bands: ['dayOfYear'],
            min: [0],
            max: [366],
            palette: ['00FFFF', '000099']
        }),
        normalize({
            type: 'continuous',
            bands: ['daysFromTarget'],
            min: [0],
            max: [183],
            palette: ['00FF00', 'FF0000']
        })
    ]
})

const sensorPresets = new Map(
    RADAR_SENSORS.map(sensor => [sensor, presetsFor(radarPolarisations(sensor))])
)

export const visualizations = sensorPresets.get(SENTINEL_1)
