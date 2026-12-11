import {describe, expect, it} from 'vitest'

import {UNSUPPORTED_COLLECTION_BANDS} from '#sepal/recipe/collectionBands'
import {configurationFindings, IMAGE_OUTPUT} from '#sepal/recipe/output/readiness'
import ccdc from '#sepal/recipe/type/ccdc'
import phenology from '#sepal/recipe/type/phenology'

describe.each([
    ['CCDC', ccdc, 'breakpointBands', band => [band]],
    ['Phenology', phenology, 'band', band => band]
])('%s collection measures', (_name, definition, field, selection) => {
    it.each([
        ['BASEMAPS', 'DISABLED', 'green1', true],
        ['DAILY', 'ENABLED', 'green1', true],
        ['DAILY', 'DISABLED', 'green1', false],
        ['BASEMAPS', 'DISABLED', 'brightness', true],
        ['NICFI', 'DISABLED', 'brightness', true],
        ['DAILY', 'ENABLED', 'brightness', true],
        ['DAILY', 'DISABLED', 'brightness', true],
        ['DAILY', 'DISABLED', 'swir1', true]
    ])('judges %s with histogram matching %s, band %s (refused: %s)', (source, histogramMatching, band, refused) => {
        const recipe = {model: {
            sources: {dataSetType: 'PLANET', dataSets: {PLANET: [source]}, [field]: selection(band)},
            options: {histogramMatching}
        }}

        const findings = configurationFindings(definition, recipe, IMAGE_OUTPUT, {recordsOf: () => []})
            .filter(({code}) => code === UNSUPPORTED_COLLECTION_BANDS)

        expect(findings).toEqual(refused ? [{code: UNSUPPORTED_COLLECTION_BANDS, path: ['model', 'sources', field], unsupported: [band]}] : [])
    })
})
