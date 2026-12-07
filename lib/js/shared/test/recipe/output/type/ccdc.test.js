import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

import {processingEvidence, processingOfProducer} from '#sepal/recipe/changeAlerts/processing'
import {AVAILABLE_BANDS} from '#sepal/recipe/output/provider'
import {readImageOutput, readReadiness} from '#sepal/recipe/output/readImageOutput'
import {recipeType} from '#sepal/recipe/recipeTypeRegistry'
import {buildRecipeDependencyGraph} from '#sepal/recipe/source/dependencyGraph'
import {ccdcMeasures, ccdcOutputBands, ccdcPhysicalBands, fittedMeasures, measuresFor, requestedMeasures} from '#sepal/recipe/type/ccdc'

// The persisted type and the policy are written as literals: a production rename must not make this pass.
const declaration = () => recipeType('CCDC').imageOutput

const model = ({dataSets, corrections, breakpointBands = ['ndvi'], compose}) => ({
    sources: {dataSets, breakpointBands},
    options: {...(corrections === undefined ? {} : {corrections}), ...(compose === undefined ? {} : {compose})}
})

const landsat = overrides => model({dataSets: {LANDSAT: ['LANDSAT_8']}, ...overrides})

const measures = (recipeModel, classificationBands, nativeBands) =>
    ccdcMeasures({model: recipeModel, classificationBands, nativeBands})

const EIGHT_BAND_DAILY = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8']

const planet = ({source, histogramMatching}) => ({
    sources: {dataSets: {PLANET: [source]}, breakpointBands: ['ndvi']},
    options: {...(histogramMatching === undefined ? {} : {histogramMatching})}
})

describe('the measures a CCDC recipe can fit', () => {
    it('offers every band its optical collection computes, not only the breakpoint measures', () => {
        assert.ok(
            new Set(['red', 'nir', 'ndvi', 'nbr', 'greenness']).isSubsetOf(new Set(measures(landsat())))
        )
    })

    it('follows the data sets, so a band no contributing data set carries is not offered', () => {
        assert.ok(measures(landsat()).includes('thermal'))
        assert.ok(
            !measures(model({dataSets: {SENTINEL_2: ['SENTINEL_2']}})).includes('thermal')
        )
    })

    it('reads reflectance from the collection options, as the collection is built', () => {
        assert.ok(measures(landsat({corrections: []})).includes('pan'))
        assert.ok(!measures(landsat({corrections: ['SR']})).includes('pan'))
    })

    // lib/js/ee/src/timeSeries/collection.js derives the ratio for a radar collection whenever it is asked
    // for, so it is a measure CCDC can break on - as the sources panel has always offered.
    for (const [sensor, bands] of [
        ['SENTINEL_1', ['VV', 'VH', 'ratio_VV_VH', 'orbit']],
        ['ALOS_2', ['HH', 'HV', 'ratio_HH_HV', 'orbit']]
    ]) {
        it(`offers the derived ratio of a ${sensor} collection`, () => {
            assert.deepEqual(measures(model({dataSets: {[sensor]: [sensor]}, breakpointBands: [bands[0]]})), bands)
        })
    }

    it('offers the bands a basemap collection carries, with the indexes they support', () => {
        const basemap = measures(planet({source: 'NICFI'}), [], EIGHT_BAND_DAILY)

        assert.deepEqual(basemap.slice(0, 4), ['blue', 'green', 'red', 'nir'])
        assert.ok(basemap.includes('ndvi'))
        assert.ok(basemap.includes('evi'))
        assert.ok(!basemap.includes('redEdge'))
    })

    it('offers the additional measures of eight-band Planet Daily imagery', () => {
        const daily = measures(planet({source: 'DAILY'}), [], EIGHT_BAND_DAILY)

        assert.ok(
            new Set(['redEdge', 'yellow', 'aerosol', 'green1', 'ndvi']).isSubsetOf(new Set(daily))
        )
    })

    it('offers only four measures for four-band Planet Daily imagery', () => {
        const daily = measures(planet({source: 'DAILY'}), [], ['B1', 'B2', 'B3', 'B4', 'udm1'])

        assert.deepEqual(daily.slice(0, 4), ['blue', 'green', 'red', 'nir'])
        assert.ok(!daily.includes('redEdge'))
    })

    it('offers only the matched measures when Planet Daily imagery is histogram-matched', () => {
        const matched = measures(planet({source: 'DAILY', histogramMatching: 'ENABLED'}), [], EIGHT_BAND_DAILY)

        assert.deepEqual(matched.slice(0, 4), ['blue', 'green', 'red', 'nir'])
        assert.ok(!matched.includes('redEdge'))
    })

    // Only the bands addClassificationBands actually adds: `class` and `class_probability` are neither
    // selected nor scaled there, so CCDC never receives them.
    it('adds the regression and per-class probabilities a classification contributes, and nothing else', () => {
        const withClassification = measures(landsat(), ['class', 'regression', 'class_probability', 'probability_1'])

        assert.ok(withClassification.includes('regression'))
        assert.ok(withClassification.includes('probability_1'))
        assert.ok(!withClassification.includes('class'))
        assert.ok(!withClassification.includes('class_probability'))
    })

    // The date bands survive compositing but not segmentation: getCollection$ is asked for measures to fit. A
    // MEDOID composite keeps all three, so its collection is where they would appear.
    it('never offers the date bands, whatever the composite would keep', () => {
        const composed = measures(landsat({compose: 'MEDOID'}))

        assert.ok(!composed.includes('unixTimeDays'))
        assert.ok(!composed.includes('dayOfYear'))
        assert.ok(!composed.includes('daysFromTarget'))
        assert.ok(new Set(['red', 'nir', 'ndvi', 'nbr']).isSubsetOf(new Set(composed)))
    })

    // lib/js/ee/src/planet/collection.js adds an RGB brightness and the date bands to every Planet image as working bands.
    // That brightness is not the tasseled cap's, whose SWIR inputs Planet lacks.
    it('never catalogues the working bands a Planet collection\'s processing adds, and keeps its spectral bands', () => {
        for (const source of ['BASEMAPS', 'DAILY']) {
            const catalogue = ccdcOutputBands(measures(planet({source})))

            assert.deepEqual(
                catalogue.filter(band => /^(brightness|dayOfYear|daysFromTarget|targetDayCloseness|unixTimeDays)_/.test(band)),
                []
            )
            assert.ok(['red_coefs', 'nir_rmse', 'ndvi_magnitude'].every(band => catalogue.includes(band)))
        }
    })

    it('offers nothing of a Planet Daily collection no imagery contributes to', () => {
        assert.deepEqual(measures(planet({source: 'DAILY'}), [], []), [])
    })

    it('never catalogues the bands fitting a date band would produce, and keeps the segment bands', () => {
        const catalogue = ccdcOutputBands(measures(landsat({compose: 'MEDOID'})))

        assert.deepEqual(
            catalogue.filter(band => /^(unixTimeDays|dayOfYear|daysFromTarget)_/.test(band)),
            []
        )
        assert.deepEqual(
            catalogue.slice(0, 5),
            ['tStart', 'tEnd', 'tBreak', 'numObs', 'changeProb']
        )
        assert.ok(
            new Set(['red_coefs', 'red_rmse', 'red_magnitude', 'ndvi_coefs']).isSubsetOf(new Set(catalogue))
        )
    })

    // A saved breakpoint band is intent, not evidence: a collection that no longer carries it cannot be
    // asked to produce it, so advertising it as available would offer an export that cannot run. The stale
    // configuration itself is left exactly as the user saved it.
    it('does not offer a configured breakpoint measure its data sets no longer carry', () => {
        const stale = model({dataSets: {SENTINEL_2: ['SENTINEL_2']}, breakpointBands: ['thermal']})

        assert.ok(!measures(stale).includes('thermal'))
        assert.deepEqual(stale.sources.breakpointBands, ['thermal'])
    })

    it('offers each measure once', () => {
        const offered = measures(landsat({breakpointBands: ['ndvi', 'ndvi', 'red']}))

        assert.equal(offered.filter(measure => measure === 'ndvi').length, 1)
        assert.equal(offered.filter(measure => measure === 'red').length, 1)
    })
})

describe('the physical bands CCDC measures produce', () => {
    it('carries the timing bands first, then every measure\'s coefficients, rmse and magnitude', () => {
        assert.deepEqual(ccdcOutputBands(['ndvi', 'red']), [
            'tStart', 'tEnd', 'tBreak', 'numObs', 'changeProb',
            'ndvi_coefs', 'ndvi_rmse', 'ndvi_magnitude',
            'red_coefs', 'red_rmse', 'red_magnitude'
        ])
    })

    // Coefficients are one array per segment of one coefficient per term; everything else is one value per
    // segment. Neither can be pyramided by averaging, which is why CCDC exports with `sample` throughout.
    it('states two array dimensions for coefficients, one for every other band, and sample throughout', () => {
        assert.deepEqual(ccdcPhysicalBands(['tStart', 'ndvi_coefs', 'ndvi_rmse']), [
            {name: 'tStart', dataType: {arrayDimensions: 1}, pyramidingPolicy: 'sample'},
            {name: 'ndvi_coefs', dataType: {arrayDimensions: 2}, pyramidingPolicy: 'sample'},
            {name: 'ndvi_rmse', dataType: {arrayDimensions: 1}, pyramidingPolicy: 'sample'}
        ])
    })

    it('names the measures the requested physical bands are built from', () => {
        assert.deepEqual(
            measuresFor(['red_coefs', 'tStart', 'red_rmse', 'ndvi_magnitude']),
            ['red', 'ndvi']
        )
    })

    it('refuses a physical band no measure produces', () => {
        assert.throws(() => measuresFor(['ndvi']), /Not a CCDC output band: ndvi/)
    })
})

// What a request for a CCDC's image asks it to fit - read once, by execution (lib/js/ee/src/timeSeries/ccdc.js) and by
// the routes judging the request alike (modules/gee/src/jobs/requestedBands.js) - and what its collection then builds.
describe('the measures a request for a CCDC\'s image asks it to fit', () => {
    it('are those the physical bands it names are built from, timing bands building from none', () => {
        assert.deepEqual(requestedMeasures({outputBands: ['probability_1_coefs', 'tStart', 'ndvi_rmse', 'probability_1_magnitude']}), ['probability_1', 'ndvi'])
        assert.deepEqual(requestedMeasures({outputBands: ['tStart', 'tBreak', 'changeProb']}), [])
    })

    it('are those it selects where it names no physical band', () => {
        assert.deepEqual(requestedMeasures({selection: ['ndvi', 'regression']}), ['ndvi', 'regression'])
        assert.deepEqual(requestedMeasures({selection: ['ndvi'], outputBands: []}), ['ndvi'])
        assert.deepEqual(requestedMeasures(), [])
    })

    it('are none for the count map product', () => {
        assert.deepEqual(requestedMeasures({selection: ['regression'], visualizationType: 'COUNT'}), [])
    })

    it('refuse a band that is no CCDC output, as execution does', () => {
        assert.throws(() => requestedMeasures({outputBands: ['count'], visualizationType: 'COUNT'}), /Not a CCDC output band: count/)
    })

    it('are fitted with the breakpoint bands, the count fitting those alone', () => {
        const model = {sources: {breakpointBands: ['ndvi', 'probability_1']}}

        assert.deepEqual(fittedMeasures(model, requestedMeasures({outputBands: ['regression_coefs']})), ['regression', 'ndvi', 'probability_1'])
        assert.deepEqual(fittedMeasures(model, requestedMeasures({visualizationType: 'COUNT'})), ['ndvi', 'probability_1'])
    })
})

describe('the registered CCDC output provider', () => {
    // Its measures depend on a classification it cannot read, so it asks what it makes available rather than
    // what an unrequested image happens to hold - which is only the breakpoint measures.
    it('asks for its available bands rather than the bands of its running image', () => {
        assert.equal(declaration().observes, AVAILABLE_BANDS)
    })

    it('describes nothing when its available bands cannot be established', () => {
        assert.equal(declaration().describe({recipe: {model: landsat()}, observation: () => null}), null)
    })

    it('gives every available band its physical facts and CCDC\'s export policy', () => {
        assert.deepEqual(
            declaration().describe({recipe: {model: landsat()}, observation: () => ({bands: [{name: 'tStart'}, {name: 'red_coefs'}]})}),
            {
                bands: [
                    {name: 'tStart', dataType: {arrayDimensions: 1}, pyramidingPolicy: 'sample'},
                    {name: 'red_coefs', dataType: {arrayDimensions: 2}, pyramidingPolicy: 'sample'}
                ],
                evidence: [processingEvidence(processingOfProducer(landsat()))]
            }
        )
    })

    for (const [dataSets, scale] of [[{LANDSAT: ['LANDSAT_8']}, 0.001], [{SENTINEL_1: ['SENTINEL_1']}, 1], [{PLANET: ['BASEMAPS']}, 1]]) {
        it(`states established regression units for ${JSON.stringify(dataSets)} without changing probability declarations`, () => {
            const recipe = {model: {sources: {dataSets, classification: 'classifier'}}}
            const described = declaration().describe({recipe, observation: () => ({bands: ['regression_coefs', 'regression_rmse', 'regression_magnitude', 'probability_1_coefs', 'numObs'].map(name => ({name}))})})

            assert.deepEqual(described.bands.map(({encoding}) => encoding), [{scale, offset: 0}, {scale, offset: 0}, {scale, offset: 0}, undefined, undefined])
        })
    }

    it('does not modify the observation it was given', () => {
        const observation = {bands: [{name: 'tStart'}, {name: 'ndvi_coefs'}]}
        const before = JSON.stringify(observation)

        const derived = declaration().describe({recipe: {model: landsat()}, observation: () => observation})

        assert.deepEqual(JSON.stringify(observation), before)
        assert.notEqual(derived.bands, observation.bands)
    })

    it('describes an empty catalogue as an empty band list', () => {
        assert.deepEqual(
            declaration().describe({recipe: {model: landsat()}, observation: () => ({bands: []})}),
            {bands: [], evidence: [processingEvidence(processingOfProducer(landsat()))]}
        )
    })
})

describe('reading the image output of a CCDC whose configuration is unfinished', () => {
    const observation = {bands: [{name: 'tStart'}, {name: 'regression_coefs'}]}

    it('describes its available bands, stating no encoding, while its model is empty', () => {
        const read = readOutput({id: 'ccdc-1', type: 'CCDC', model: {}}, observation)

        assert.equal(read.status, 'READY')
        assert.deepEqual(read.description.output.bands, [
            {name: 'tStart', dataType: {arrayDimensions: 1}, pyramidingPolicy: 'sample'},
            {name: 'regression_coefs', dataType: {arrayDimensions: 2}, pyramidingPolicy: 'sample'}
        ])
    })

    for (const [absence, recipe] of [['omitted', {id: 'ccdc-1', type: 'CCDC'}], ['null', {id: 'ccdc-1', type: 'CCDC', model: null}]]) {
        it(`reads a model that is ${absence} as an empty one`, () => {
            assert.deepEqual(readOutput(recipe, observation), readOutput({...recipe, model: {}}, observation))
        })
    }
})

// TMask screens observations with two of the bands CCDC segments, so an enabled one - exactly two bands, as execution passes
// it - must use breakpoint bands. Whatever segments the pixel is refused for it; the count and the observations are not.
describe('a CCDC whose TMask uses a band that is not a breakpoint band', () => {
    for (const operation of ['IMAGE_OUTPUT', 'PIXEL_SEGMENTS']) {
        it(`cannot run ${operation}, refused at its TMask bands, which name what is missing`, () => {
            const recipe = ccdcWith({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1']})

            const readiness = readinessOf(recipe, operation)

            assert.equal(readiness.status, 'NOT_READY')
            assert.deepEqual(readiness.findings.map(({code, path, missing, recipePath}) => ({code, path, missing, recipePath})), [
                {code: 'NON_BREAKPOINT_TMASK_BANDS', path: ['model', 'ccdcOptions', 'tmaskBands'], missing: ['swir1'], recipePath: [recipe.id]}
            ])
        })
    }

    it('names each of its bands that is not a breakpoint band', () => {
        const recipe = ccdcWith({breakpointBands: ['ndvi'], tmaskBands: ['green', 'swir1']})

        assert.deepEqual(readinessOf(recipe, 'IMAGE_OUTPUT').findings.map(({missing}) => missing), [['green', 'swir1']])
    })

    for (const operation of ['COUNT', 'PIXEL_OBSERVATIONS']) {
        it(`can still run ${operation}, which segments nothing`, () => {
            const recipe = ccdcWith({breakpointBands: ['green', 'ndvi'], tmaskBands: ['green', 'swir1']})

            assert.equal(readinessOf(recipe, operation).status, 'READY')
        })
    }
})

describe('a CCDC whose TMask is not enabled, or uses breakpoint bands', () => {
    for (const [_case, tmaskBands] of [
        ['a preset, which saves no TMask', undefined],
        ['no TMask band', []],
        ['one band, which execution does not pass', ['swir1']],
        ['three bands, which execution does not pass', ['green', 'swir1', 'nir']],
        ['two breakpoint bands', ['green', 'ndvi']]
    ]) {
        for (const operation of ['IMAGE_OUTPUT', 'PIXEL_SEGMENTS']) {
            it(`can run ${operation} with ${_case}`, () => {
                const recipe = ccdcWith({breakpointBands: ['green', 'ndvi'], tmaskBands})

                assert.equal(readinessOf(recipe, operation).status, 'READY')
            })
        }
    }
})

const ccdcWith = ({breakpointBands, tmaskBands}) => ({
    id: 'ccdc-1',
    type: 'CCDC',
    model: {
        aoi: {type: 'POLYGON', path: [[0, 0], [0, 1], [1, 1]]},
        dates: {startDate: '2020-01-01', endDate: '2021-01-01'},
        sources: {dataSets: {LANDSAT: ['LANDSAT_8']}, breakpointBands},
        options: {corrections: ['SR']},
        ccdcOptions: {dateFormat: 1, minObservations: 6, ...(tmaskBands === undefined ? {} : {tmaskBands})}
    }
})

const readinessOf = (recipe, operation) => readReadiness({
    graph: buildRecipeDependencyGraph({rootRecipe: recipe, recipesById: new Map([[recipe.id, recipe]])}),
    operation,
    declarationFor: ({type}) => recipeType(type)?.imageOutput,
    readinessFor: ({type}) => recipeType(type)
}).readiness

// The public read of a recipe held alone, its available bands observed and its readiness judged.
const readOutput = (recipe, observation) => readImageOutput({
    graph: buildRecipeDependencyGraph({rootRecipe: recipe, recipesById: new Map([[recipe.id, recipe]])}),
    declarationFor: ({type}) => recipeType(type)?.imageOutput,
    observationFor: ({type, id}) => type === 'RECIPE_REF' && id === recipe.id ? observation : undefined,
    readinessFor: ({type}) => recipeType(type)
})
