import moment from 'moment'
import {map, switchMap} from 'rxjs'

import {requireProvidedOutputs$} from '#gee/jobs/requestedBands'
import {toFeatureCollection$} from '#sepal/ee/aoi'
import ee from '#sepal/ee/ee'
import {hasImagery as hasOpticalImagery} from '#sepal/ee/optical/collection'
import {hasImagery as hasPlanetImagery} from '#sepal/ee/planet/collection'
import {hasRadarImagery} from '#sepal/ee/radar/collection'
import tile from '#sepal/ee/tile'
import {getCollection$} from '#sepal/ee/timeSeries/collection'
import {ClientException} from '#sepal/exception'
import {collectionType, OPTICAL, planetSource, RADAR, radarCollectionSensor} from '#sepal/recipe/collectionType'
import {timeSeriesChunkNoData} from '#sepal/recipe/timeSeriesChunkNoData'
import timeSeriesType from '#sepal/recipe/type/timeSeries'

import {resolveImageOutput$} from './imageOutput.js'
import {startImageToWorkspaceExport$} from './toWorkspace.js'

// Each request - the tile ids, a tile's date ranges, a chunk's export - is held to what the recipe's image output
// requires (imageOutput.js) before it tiles or reads anything else, whatever a previous request established. The
// download reads an indicator of the collection rather than the image, but every requirement on that image concerns
// the collection both build - the Classification its Sources select trainable, whatever indicators are named. Then the
// indicators the Classification computes must be ones it provides (requireProvidedOutputs$): planning judges every
// indicator the download names, each chunk its own. Establishing readiness may itself read Earth Engine.
export const timeSeriesTiles$ = ({image}) => {
    const {recipe, tileSize} = image
    return ready$(recipe, indicatorsOf(image)).pipe(
        switchMap(() => tiling$(recipe, tileSize)),
        switchMap(({tiles}) => ee.getInfo$(tiles.aggregate_array('system:index'), 'time-series tile ids')),
        map(tileIds => ({tileIds, ...(regressionDownload(image) && {freshIndicators: ['regression']})}))
    )
}

// One computation for the whole tile, not one per date range.
export const timeSeriesChunks$ = ({image, tileId, dateRanges}) => {
    const {recipe, tileSize} = image
    return ready$(recipe, indicatorsOf(image)).pipe(
        switchMap(() => tiling$(recipe, tileSize)),
        switchMap(({tiles}) => {
            const geometry = tileFeature(tiles, tileId).geometry()
            return ee.getInfo$(
                ee.List(dateRanges.map(({startDate, endDate}) => hasImagery(recipe, geometry, ee.Date(startDate), ee.Date(endDate)))),
                'time-series date ranges with imagery'
            )
        }),
        map(flags => ({dateRanges: dateRanges.filter((_range, index) => flags[index])}))
    )
}

export const startTimeSeriesChunkExport$ = ({description, image: {recipe, indicator, tileSize, filenamePrefix, scale, crs, crsTransform, shardSize, fileDimensions}, tileId, tileIndex, startDate, endDate, regressionDestinationChecked, opticalNoData, int16NoData}, {sepalUser}) =>
    ready$(recipe, [indicator]).pipe(
        map(() => {
            if (regressionDownload({recipe, indicator}) && regressionDestinationChecked !== true) {
                throw new ClientException('Regression downloads require a fresh indicator destination. Start a new task with the updated task runner and a fresh destination.')
            }
        }),
        switchMap(() => tiling$(recipe, tileSize)),
        switchMap(({aoiGeometry, tiles}) => timeSeries$({recipe, indicator, aoiGeometry, feature: tileFeature(tiles, tileId), startDate, endDate})),
        switchMap(timeSeries => {
            const chunkDescription = `${filenamePrefix || description}_${tileIndex}_${startDate}_${endDate}`
            // Concurrent runs of one recipe must not share, or clean up, each other's folder.
            const folder = `${chunkDescription}_${moment().format('YYYY-MM-DD_HH:mm:ss.SSS')}`
            const noData = timeSeriesChunkNoData({dataSets: recipe.model.sources?.dataSets, indicator, opticalNoData, int16NoData})
            return startImageToWorkspaceExport$({
                image: noData === undefined ? timeSeries : timeSeries.unmask({value: noData, sameFootprint: false}),
                ...noData !== undefined && {region: timeSeries.geometry(), fileFormat: 'GeoTIFF', formatOptions: {noData}},
                folder, description: chunkDescription, scale, crs, crsTransform, shardSize, fileDimensions
            }, {sepalUser})
        })
    )

// The recipe's image output, described and ready, over its own AOI; then the indicators it is asked for. Judged as a Time
// Series whatever type it states, since what is built is a Time Series' collection.
const ready$ = (recipe, indicators) => {
    const built = {...recipe, type: timeSeriesType.type}
    return resolveImageOutput$(built).pipe(
        switchMap(() => requireProvidedOutputs$({recipe: built, requested: indicators}))
    )
}

const regressionDownload = image =>
    Boolean(image.recipe.model.sources.classification) && indicatorsOf(image).includes('regression')

// The indicators a download names. A task started by an earlier release names one, `indicator`.
const indicatorsOf = ({indicators, indicator}) =>
    indicators?.length ? indicators : [indicator].filter(Boolean)

// The aoi is resolved before any of the export graph is built: an ASSET or RECIPE aoi is a descriptor whose
// geometry only Earth Engine can supply, and tile() needs the real collection. The whole aoi filters the source
// collection; each tile's own geometry is responsible for imagery checks and final clipping.
const tiling$ = (recipe, tileSize) =>
    toFeatureCollection$(recipe.model.aoi).pipe(
        map(featureCollection => ({aoiGeometry: featureCollection.geometry(), tiles: tile(featureCollection, tileSize)}))
    )

const tileFeature = (tiles, tileId) =>
    tiles.filterMetadata('system:index', 'equals', tileId).first()

const timeSeries$ = ({recipe, indicator, aoiGeometry, feature, startDate, endDate}) =>
    getCollection$({
        recipe,
        geometry: aoiGeometry,
        bands: [indicator],
        startDate,
        endDate,
        allowAlos2: true
    }).pipe(
        map(images => {
            images = images.select(indicator)
            const distinctDateImages = images.distinct('date')
            const timeSeries = ee.ImageCollection(
                ee.Join.saveAll('images')
                    .apply({
                        primary: distinctDateImages,
                        secondary: images,
                        condition: ee.Filter.equals({
                            leftField: 'date',
                            rightField: 'date'
                        })
                    })
                    .map(image => ee.ImageCollection(ee.List(image.get('images')))
                        .median()
                        .rename(image.getString('date'))
                    ))
                .toBands()
                .regexpRename('.*(.{10})', '$1')
                .clip(feature.geometry())
            return timeSeries.select(timeSeries.bandNames().sort())
        })
    )

const hasImagery = (recipe, geometry, startDate, endDate) => {
    const sources = recipe.model.sources
    const dataSets = sources.dataSets
    const {corrections, orbits} = recipe.model.options
    switch (collectionType(dataSets)) {
        case RADAR:
            return hasRadarImagery({sensor: radarCollectionSensor(dataSets), geometry, startDate, endDate, orbits})
        case OPTICAL:
            return hasOpticalImagery({
                dataSets: extractDataSets(dataSets),
                reflectance: corrections?.includes('SR') ? 'SR' : 'TOA',
                cloudPercentageThreshold: sources.cloudPercentageThreshold,
                geometry, startDate, endDate
            })
        default:
            return hasPlanetImagery({sources: {...sources, source: planetSource(dataSets)}, geometry, startDate, endDate})
    }
}

const extractDataSets = sources =>
    Object.values(sources)
        .flat()
        .map(dataSet =>
            dataSet === 'LANDSAT_TM'
                ? ['LANDSAT_4', 'LANDSAT_5']
                : dataSet === 'LANDSAT_TM_T2'
                    ? ['LANDSAT_4_T2', 'LANDSAT_5_T2']
                    : dataSet
        )
        .flat()
