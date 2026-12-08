import {radarCollectionSensor} from '#sepal/recipe/collectionType'
import {IMAGE_OUTPUT} from '#sepal/recipe/output/product'
import {radarPolarisations} from '#sepal/recipe/radar/sensors'
import {ANNUAL_MOSAIC, annualMosaicRecipe} from '#sepal/recipe/type/landTrendr'
import {visualizationOptions as opticalVisualizationOptions} from '~/app/home/body/process/recipe/opticalMosaic/visualizations'
import {normalize} from '~/app/home/map/visParams/visParams'
import {msg} from '~/translate'

import {bandPresentation} from './bands'

// Registered on the recipe type, so it feeds the visualization properties
// attached to exports - which only ever contain change bands.
export const getPreSetVisualizations = recipe =>
    changeVisualizations(recipe.model.dates, radarValueRange(recipe))

// The styles for the product a layer's read described, and none while it describes nothing: a year that cannot be
// shown offers nothing to draw, and its layer form stays usable to choose another.
export const visualizationOptions = (recipe, {description} = {}) => {
    if (!description) {
        return []
    }
    const {product} = description.output
    if (product?.name === ANNUAL_MOSAIC) {
        const range = radarValueRange(recipe)
        return range ? annualRadarVisualizationOptions(recipe, range) : opticalVisualizationOptions(annualMosaicRecipe(recipe, product.parameters.year))
    }
    return changeVisualizationOptions(recipe)
}

const radarValueRange = recipe => {
    const {index, dataSets} = recipe.model?.sources || {}
    const sensor = radarCollectionSensor(dataSets)
    if (!sensor) {
        return null
    }
    const [co, cross] = radarPolarisations(sensor)
    return index === co ? [-20, 0] : index === cross ? [-25, -5] : [-5, 20]
}

const annualRadarVisualizationOptions = (recipe, [min, max]) => {
    const index = recipe.model.sources.index
    const presentation = bandPresentation(recipe, {name: ANNUAL_MOSAIC})
    return index ? [{
        label: msg('process.landTrendr.layers.imageLayer.preSets'),
        options: [{value: index, label: presentation[index].label, visParams: normalize({
            type: 'continuous', bands: [index], min: [min], max: [max], palette: ['#000000', '#FFFFFF']
        })}]
    }] : []
}

const changeVisualizationOptions = recipe => {
    const presentation = bandPresentation(recipe, {name: IMAGE_OUTPUT})
    return [{
        label: msg('process.landTrendr.layers.imageLayer.preSets'),
        options: getPreSetVisualizations(recipe).map(visParams => {
            const band = visParams.bands[0]
            return {value: band, label: presentation[band].label, visParams}
        })
    }]
}

const changeVisualizations = ({startYear, endYear}, radarRange) => [
    normalize({
        type: 'continuous',
        bands: ['mag'],
        min: [radarRange ? -6 : -3000],
        max: [radarRange ? 6 : 3000],
        // ColorBrewer RdYlGn (reversed: green = gain, red = loss)
        palette: radarRange
            ? '#2166AC, #67A9CF, #F7F7F7, #EF8A62, #B2182B'
            : '#006837, #1a9850, #66bd63, #a6d96a, #d9ef8b, #ffffbf, #fee08b, #fdae61, #f46d43, #d73027, #a50026'
    }),
    normalize({
        type: 'continuous',
        bands: ['yod'],
        dataType: 'year',
        min: [startYear],
        max: [endYear],
        // Tol rainbow (same palette used for date/year bands elsewhere,
        // e.g. changeAlerts/ccdcSlice)
        palette: '#781C81, #3F60AE, #539EB6, #6DB388, #CAB843, #E78532, #D92120'
    }),
    normalize({
        type: 'continuous',
        bands: ['dur'],
        min: [1],
        max: [10],
        palette: '#FFFFCC, #41B6C4, #225EA8'
    }),
    normalize({
        type: 'continuous',
        bands: ['preval'],
        // Full ±10000 range: index bands are on the ×10000 int16 scale, and
        // several selectable indices (nbr, ndwi, ndbi, ui, ...) legitimately
        // run negative, e.g. NBR over burn scars, water, or bare soil.
        min: [radarRange?.[0] ?? -10000],
        max: [radarRange?.[1] ?? 10000],
        palette: '#EDF8B1, #7FCDBB, #2C7FB8'
    }),
    normalize({
        type: 'continuous',
        bands: ['postval'],
        min: [radarRange?.[0] ?? -10000],
        max: [radarRange?.[1] ?? 10000],
        palette: '#EDF8B1, #7FCDBB, #2C7FB8'
    }),
    normalize({
        type: 'continuous',
        bands: ['rmse'],
        min: [0],
        max: [radarRange ? 4 : 1000],
        palette: '#EDF8B1, #7FCDBB, #2C7FB8'
    }),
    normalize({
        type: 'continuous',
        bands: ['sig'],
        // Magnitude in multiples of the fit RMSE; ~1-3 is the interesting
        // range, beyond ~10 everything is unambiguous.
        min: [0],
        max: [10],
        palette: '#000000, #480000, #710101, #BA0000, #FF0000, #FFA500, #FFFF00, #79C900, #006400'
    })
]
