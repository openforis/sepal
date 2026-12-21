import {collectionMeasures} from '#sepal/recipe/collectionBands'
import {dataSetDates, excludedDataSets} from '#sepal/recipe/dataSetAvailability'
import {radarMeasures} from '#sepal/recipe/radar/collectionMeasures'
import {RADAR_SENSORS, SENTINEL_1} from '#sepal/recipe/radar/sensors'
import {supportProbability, supportRegression} from '#sepal/recipe/type/classification'
import {PLANET_SOURCES} from '#sepal/recipe/type/planetMosaic'
import {getAvailableBands as getAvailableOpticalBands, getGroupedBandOptions as getGroupedOpticalBandOptions} from '~/app/home/body/process/recipe/opticalMosaic/bands'
import {getDataSetIds as opticalDataSetIds, getDataSetOptions as opticalDataSetOptions, isOpticalDataSet, toSources as toOpticalSources} from '~/app/home/body/process/recipe/opticalMosaic/sources'
import {TEMPORAL_PLANET_BANDS, temporalPlanetBandOptions} from '~/app/home/body/process/recipe/planetMosaic/bands'
import {getDataSetOptions as planetDataSetOptions, toSources as toPlanetSources} from '~/app/home/body/process/recipe/planetMosaic/sources'
import {radarBandPresentation} from '~/app/home/body/process/recipe/radarMosaic/bands'
import format from '~/format'

import {msg} from './translate'

// The data sets Sources offer of a collection type (OPTICAL, RADAR or PLANET), judged against the days the recipe's
// execution reads, under the correction it reads them with (`period`, the dataSetPeriod its shared type declares). One
// that may hold no imagery then cannot be chosen anew. One the draft has `chosen` stays chosen and can be removed, its
// tooltip saying when it holds imagery (imageryLabel): a date change takes no choice away. Once removed, it is offered
// again only by a period it may hold imagery in.
// What a selection none of which may contribute needs is said beside the data sets (dataSetPeriodRequirement.js).
// Without a period, none is judged.
export const dataSetOptions = ({type, period, chosen, radarSensors}) => {
    const kept = asList(chosen)
    return typeDataSetOptions(type, radarSensors).map(option => {
        if (!excludedDataSets([option.value], period).length) {
            return option
        }
        return kept.includes(option.value)
            ? {...option, tooltip: [imageryLabel(option.value, period), option.tooltip]}
            : {...option, neverSelected: true}
    })
}

// What Sources start a collection type with when the type changes: its first data set that may hold imagery in `period`.
export const defaultDataSet = (type, period, radarSensors = [SENTINEL_1]) =>
    dataSetIdsOf(type, radarSensors)
        .find(dataSet => !excludedDataSets([dataSet], period).length)

const dataSetIdsOf = (type, radarSensors) => {
    switch (type) {
        case 'OPTICAL': return opticalDataSetIds()
        case 'RADAR': return radarSensors
        case 'PLANET': return PLANET_SOURCES
        default: return []
    }
}

// Save the outgoing selection only on a source switch. Ordinary dataset, processing and evidence changes keep their bands.
export const switchCollectionSource = ({current, target, draft = {selections: {}}, defaults, period, options}) => {
    const radar = current.type === 'RADAR' && current.dataSets[0]
    const currentSource = current.type === 'RADAR' ? radar : current.type
    // An unavailable source displays a blank form without replacing its remembered selection.
    const selections = currentSource && (draft.source !== null || current.dataSets.length)
        ? {...draft.selections, [currentSource]: current}
        : draft.selections
    const lastRadar = radar || draft.lastRadar
    const type = isRadarDataSet(target) ? 'RADAR' : target
    const radarSensors = (target === 'RADAR' ? [lastRadar, ...Object.keys(defaults.RADAR)] : [target])
        .filter(sensor => Object.hasOwn(defaults.RADAR, sensor))
    const first = Object.hasOwn(defaults, type)
        ? defaultDataSet(type, period, radarSensors)
        : undefined
    const source = type === 'RADAR' ? first : type
    const band = type === 'RADAR' ? defaults.RADAR[first] : defaults[type]
    const selection = first
        ? selections[source] ?? initialSourceSelection({type, first, band, options})
        : {type, dataSets: [], bands: []}
    return {
        selection,
        draft: {selections, source: first ? source : null, lastRadar}
    }
}

const initialSourceSelection = ({type, first, band, options}) => {
    const dataSets = [first]
    const bands = band && collectionMeasures({sources: {dataSets: toSources(dataSets)}, options}).includes(band)
        ? [band]
        : []
    return {type, dataSets, bands}
}

// What Sources propose of the data sets `preferred`, for `period`: each that may hold imagery in it, or else the first
// data set of their collection type that may (defaultDataSet), or else none, to be chosen.
export const initialDataSets = (preferred, period) => {
    const contributing = preferred.filter(dataSet => !excludedDataSets([dataSet], period).length)
    return contributing.length
        ? contributing
        : [defaultDataSet(dataSetTypeOf(preferred), period)].filter(Boolean)
}

// The collection type of data sets: optical where any is, radar where any is, and otherwise Planet.
export const dataSetTypeOf = dataSetIds => dataSetIds.some(isOpticalDataSet)
    ? 'OPTICAL'
    : dataSetIds.some(isRadarDataSet) ? 'RADAR' : 'PLANET'

const isRadarDataSet = dataSetId => RADAR_SENSORS.includes(dataSetId)

export const toSources = dataSetIds => ({
    ...toOpticalSources(dataSetIds),
    ...Object.fromEntries(dataSetIds.filter(isRadarDataSet).map(sensor => [sensor, [sensor]])),
    ...toPlanetSources(dataSetIds)
})

// The data sets a recipe's Sources choose, by identifier: none where it holds no data sets - a recipe whose Sources the
// set-up wizard has not yet committed (initialSources.js), or one saved without them.
export const toDataSetIds = sources =>
    Object.values(sources || {}).flat()

export const getAvailableBands = ({
    dataSetId,
    dataSets = [],
    corrections,
    classification: {
        classifier,
        classifierType,
        classificationLegend,
        include = ['class', 'regression', 'class_probability', 'probabilities']
    } = {}
}) => {
    const dataSetIds = dataSets || (dataSetId ? [dataSetId] : [])
    const radarSensor = dataSetIds.find(isRadarDataSet)
    const dataSetBands = dataSetIds.find(dataSetId => isOpticalDataSet(dataSetId))
        ? Object.keys(getAvailableOpticalBands(
            toOpticalRecipe({dataSetIds, corrections}),
            ['indexes', 'dataSetBands']
        ))
        : radarSensor
            ? radarMeasures(radarSensor)
            : TEMPORAL_PLANET_BANDS.flat()
    const classificationBands = getClassificationBands(classifier || classifierType, classificationLegend, include)
    return [...dataSetBands, ...classificationBands]
}

export const groupedBandOptions = ({
    dataSetId,
    dataSets = [],
    corrections,
    classification: {
        classifier,
        classifierType,
        classificationLegend,
        include = ['class', 'regression', 'class_probability', 'probabilities']
    } = {}
}) => {
    const dataSetIds = dataSets || (dataSetId ? [dataSetId] : [])
    
    const isOptical = () => dataSetIds.find(dataSetId => isOpticalDataSet(dataSetId))
    const radarSensor = dataSetIds.find(isRadarDataSet)

    const getOpticalOptions = () =>
        getGroupedOpticalBandOptions(
            toOpticalRecipe({dataSetIds, corrections}),
            ['dataSetBands', 'indexes']
        )

    const getRadarOptions = () => {
        const measures = radarMeasures(radarSensor)
        return [measures.filter(band => band !== 'orbit'), ['orbit']]
            .map(group => group.map(band => ({value: band, label: band, ...radarBandPresentation(band)})))
    }

    const getPlanetOptions = () =>
        temporalPlanetBandOptions()

    const classificationOptions =
        getClassificationOptions(classifier || classifierType, classificationLegend, include)

    const dataSetOptions = (isOptical() && getOpticalOptions() || radarSensor && getRadarOptions() || getPlanetOptions())
    
    return [...dataSetOptions, classificationOptions]
}

export const flatBandOptions = ({
    dataSetId,
    dataSets = [],
    corrections,
    classification: {
        classifier,
        classifierType,
        classificationLegend,
        include = ['class', 'regression', 'class_probability', 'probabilities']
    } = {}
}) => groupedBandOptions({
    dataSetId,
    dataSets,
    corrections,
    classification: {
        classifier,
        classifierType,
        classificationLegend,
        include
    }
}).flat()

// Grouped options with a group of their own for each choice none offers - a band the configured collection no longer
// carries, a classified output the Classification no longer provides, or one not yet known to - in the order chosen, so a
// choice saved is shown as made, where what it is refused for is said, and can be taken back. Each is named as `labelOf`
// names it (chosenBandLabel).
export const withChosenBands = (groupedOptions, chosen, labelOf) => {
    const offered = groupedOptions.flat().map(({value}) => value)
    const unoffered = [].concat(chosen ?? []).filter(band => !offered.includes(band))
    return unoffered.length
        ? [...groupedOptions, unoffered.map(band => ({value: band, label: labelOf(band)}))]
        : groupedOptions
}

const typeDataSetOptions = (type, radarSensors = [SENTINEL_1]) => {
    switch (type) {
        case 'OPTICAL': return opticalDataSetOptions()
        case 'RADAR': return radarSensors.map(value => ({
            value,
            label: msg(['sources.dataSets', value, 'label']),
            tooltip: msg(['sources.dataSets', value, 'tooltip'])
        }))
        case 'PLANET': return planetDataSetOptions()
        default: return []
    }
}

// When a data set `period` excludes holds imagery: by years where the period lies in years it holds none for, and by days
// where the period reaches into the year its imagery begins or ends, which its years would not explain.
const imageryLabel = (dataSet, period) => {
    const {fromDate, toDate, fromYear, toYear} = dataSetDates(dataSet, period.reflectance)
    const byYears = period.endYear < fromYear || (toDate !== undefined && period.startYear > toYear)
    return toDate === undefined
        ? msg('process.source.dataSets.imagery.from', {from: byYears ? `${fromYear}` : format.date(fromDate)})
        : msg('process.source.dataSets.imagery.range', {
            period: byYears ? format.yearRange(fromYear, toYear) : format.dateRange(fromDate, toDate)
        })
}

const asList = dataSets => [dataSets ?? []].flat().filter(Boolean)

const toOpticalRecipe = ({dataSetIds, corrections}) =>
    ({model: {
        type: 'MOSAIC',
        sources: {dataSets: toSources(dataSetIds)},
        compositeOptions: {
            corrections,
            compose: 'MEDIAN'
        }
    }})

// What the Classification offers, by what its classifier supports: its configuration (`classifier`, model.classifier) where a
// caller has it, so its SVM type counts, otherwise its type alone (`classifierType`).
const getClassificationBands = (classifier, classificationLegend, include) => classifier && classificationLegend
    ? [
        include.includes('class') ? ['class'] : [],
        include.includes('regression') && supportRegression(classifier) ? ['regression'] : [],
        include.includes('class_probability') && supportProbability(classifier) ? ['class_probability'] : [],
        include.includes('probabilities') && supportProbability(classifier)
            ? classificationLegend.entries.map(({value}) => `probability_${value}`)
            : []
    ].flat()
    : []

const getClassificationOptions = (classifier, classificationLegend, include) => classifier && classificationLegend && classificationLegend.entries
    ? [
        include.includes('class')
            ? [{
                mosaicMultiplier: 1,
                timeSeriesMultiplier: 1,
                value: 'class',
                label: msg('process.classification.bands.class')
            }]
            : [],
        include.includes('regression') && supportRegression(classifier)
            ? [{
                mosaicMultiplier: 100,
                timeSeriesMultiplier: 100,
                value: 'regression',
                label: msg('process.classification.bands.regression')
            }]
            : [],
        include.includes('class_probability') && supportProbability(classifier)
            ? [{
                mosaicMultiplier: 100,
                timeSeriesMultiplier: 100,
                value: 'class_probability',
                label: msg('process.classification.bands.classProbability')
            }]
            : [],
        include.includes('probabilities') && supportProbability(classifier)
            ? classificationLegend.entries.map(({value, label}) => ({
                mosaicMultiplier: 100,
                timeSeriesMultiplier: 100,
                value: `probability_${value}`,
                label: msg('process.classification.bands.probability', {class: label})
            }))
            : []
    ].flat()
    : []
