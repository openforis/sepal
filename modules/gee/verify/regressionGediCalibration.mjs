// What calibrating GEDI with field plots computes, against an independent fit of the same pairs.
//
// Synthetic plots stand at quality-filtered GEDI shots of one month in Paraguay's Chaco, Bullock et al.'s study area,
// valued by their published model (sqrt AGBD = -64.32 - 0.82 (rh5 + 100) + 6.45 sqrt(rh45 + 100) + 8.40 sqrt(rh91 + 100))
// with seeded noise. Calibrated over that month, each plot pairs with the shot it stands on unless Hansen records loss there.
//
// Pairs: each at its plot, with the plot's value and the shot's metrics - but where tiles overlap, the metrics of another
// orbit's shot at the same spot, as the plots were sampled on one tile's grid and calibration samples on another's. Fit: coefficients, standard errors, t-values,
// correction factor, R² and RMSE against ordinary least squares of the same pairs in plain JavaScript, and the
// coefficients within three standard errors of the model the values were drawn from. Footprints: at most the count
// asked for, each valued as the fit predicts from its own metrics. Too few plots fail the footprints, naming the data
// set.
//
// Read-only: the plots are held in memory and nothing is written. Runs as the service account, through the gee
// module's REST transport:
//
//   docker exec -w /usr/local/src/sepal/modules/gee gee node verify/regressionGediCalibration.mjs

import {firstValueFrom, lastValueFrom, timeout} from 'rxjs'

import {googleProjectId} from '#gee/config'
import {eeLimiter$} from '#gee/jobs/service/eeLimiter'
import {serviceAccountToken$} from '#gee/jobs/service/serviceAccountToken'
import ee from '#sepal/ee/ee'
import {DEFAULT_EE_ENDPOINT, inEEContext} from '#sepal/ee/eeContext'
import {calibratedFootprints, calibrationDiagnostics, calibrationPairs} from '#sepal/ee/regression/gediCalibration'
import {EERestClient} from '#sepal/ee/rest/eeRestClient'
import {EERestRuntime} from '#sepal/ee/restRuntime'
import {delete$, get$, postJson$} from '#sepal/httpClient'
import {DEFAULT_GEDI_CALIBRATION} from '#sepal/recipe/regression/gediCalibration'

const READ_TIMEOUT_MS = 600000
const TOLERANCE = 1e-6
// Standard errors and t-values invert X'X, whose offset heights make it less well conditioned.
const INVERSE_TOLERANCE = 1e-5
const OTHER_SHOTS = 0.02

const BOUNDS = [-60.8, -22.4, -60.2, -21.8]
const MONTH = {fromDate: '2020-11-01', toDate: '2020-12-01'}
const PLOT_COUNT = 80
const FOOTPRINT_COUNT = 500
const BULLOCK = {constant: -64.32, rh5: -0.82, rh45: 6.45, rh91: 8.40}
const NOISE = 1

const SERVICE_ACCOUNT = {
    requestId: 'verify-gedi-calibration',
    username: 'verify',
    auth: {type: 'serviceAccount'},
    projectId: googleProjectId,
    workloadTag: 'sepal-work-verify',
    endpoint: DEFAULT_EE_ENDPOINT
}

const main = async () => {
    await startRuntime()

    const plots = await syntheticPlots()
    console.info(`${plots.length} synthetic plots`)
    const dataSet = calibrationOf(plots)

    const pairs = await read(calibrationPairs(dataSet), 'pairs')
    checkPairs(pairs.features, plots)
    const diagnostics = await read(calibrationDiagnostics(dataSet), 'diagnostics')
    checkFit(diagnostics, pairs.features)
    const footprints = await read(calibratedFootprints(dataSet, ee.Geometry.Rectangle(BOUNDS)), 'footprints')
    checkFootprints(footprints.features, diagnostics)
    await checkTooFewPairs(plots)

    if (failures) {
        throw new Error(`${failures} check(s) failed`)
    }
}

const startRuntime = async () => {
    const client = new EERestClient({ee, http: {get$, postJson$, delete$}, limiter$: eeLimiter$, serviceAccountToken$})
    const runtime = new EERestRuntime({ee, serviceAccountToken$, projectId: googleProjectId, createTransport: () => client})
    await lastValueFrom(runtime.ready$(), {defaultValue: null})
}

// Plots at suitable shots of the month, valued by Bullock's model and seeded noise; where the model predicts no
// biomass, no plot.
const syntheticPlots = async () => {
    const l2a = ee.ImageCollection('LARSE/GEDI/GEDI02_A_002_MONTHLY').filterDate(MONTH.fromDate, MONTH.toDate).mosaic()
    const suitable = l2a.select('quality_flag').eq(1)
        .and(l2a.select('degrade_flag').eq(0))
        .and(l2a.select('sensitivity').gte(DEFAULT_GEDI_CALIBRATION.gedi.minSensitivity))
        .and(l2a.select('sensitivity').lte(1))
        .and(l2a.select('leaf_off_flag').eq(0))
    const projection = ee.Image(ee.ImageCollection('LARSE/GEDI/GEDI02_A_002_MONTHLY').filterBounds(ee.Geometry.Rectangle(BOUNDS)).first())
        .select('rh98').projection()
    const shots = await read(
        l2a.select(['rh5', 'rh45', 'rh91']).updateMask(suitable)
            .sample({region: ee.Geometry.Rectangle(BOUNDS), projection, numPixels: 200000, seed: 7, geometries: true})
            .limit(PLOT_COUNT * 2),
        'shots'
    )
    const noise = seeded(42)
    return shots.features
        .map(({geometry, properties: {rh5, rh45, rh91}}) => {
            const root = BULLOCK.constant + BULLOCK.rh5 * (rh5 + 100) + BULLOCK.rh45 * Math.sqrt(rh45 + 100) + BULLOCK.rh91 * Math.sqrt(rh91 + 100)
                + NOISE * (2 * noise() - 1)
            return {coordinates: geometry.coordinates, rh5, rh45, rh91, agbd: root > 0 ? root * root : null}
        })
        .filter(({agbd}) => agbd !== null)
        .slice(0, PLOT_COUNT)
}

const calibrationOf = plots => ({
    ...DEFAULT_GEDI_CALIBRATION,
    dataSetId: 'verify',
    name: 'Chaco',
    type: 'GEDI_CALIBRATED',
    plots: {
        eeTable: ee.FeatureCollection(plots.map(({coordinates, agbd}) =>
            ee.Feature(ee.Geometry.Point(coordinates), {agbd, year: 2020}))),
        valueColumn: 'agbd',
        dateColumn: 'year'
    },
    gedi: {...DEFAULT_GEDI_CALIBRATION.gedi, ...MONTH},
    footprintCount: FOOTPRINT_COUNT
})

const checkPairs = (pairs, plots) => {
    const plotAt = ({geometry: {coordinates}}) => plots.find(plot => distanceMetres(plot.coordinates, coordinates) < 1)
    const unplaced = pairs.filter(pair => {
        const plot = plotAt(pair)
        return !plot || Math.abs(plot.agbd - pair.properties.value) > TOLERANCE * plot.agbd
    })
    const otherShots = pairs.filter(pair => {
        const plot = plotAt(pair)
        return plot && ['rh5', 'rh45', 'rh91'].some(band => Math.abs(plot[band] - pair.properties[band]) > TOLERANCE)
    })
    report(pairs.length > PREDICTORS.length + 2 && unplaced.length === 0 && otherShots.length <= OTHER_SHOTS * pairs.length,
        'each pair is a plot with the metrics of the shot it stands on',
        {plots: plots.length, pairs: pairs.length, unplaced: unplaced.length, otherShots: otherShots.length})
}

const checkFit = (diagnostics, pairs) => {
    const expected = olsOf(pairs)
    const close = (actual, wanted, tolerance = TOLERANCE) => Math.abs(actual - wanted) <= tolerance * Math.max(1, Math.abs(wanted))
    const listsClose = (actual, wanted, tolerance) =>
        actual.length === wanted.length && actual.every((value, i) => close(value, wanted[i], tolerance))
    report(diagnostics.pairs === pairs.length, 'counts the pairs', {diagnostics: diagnostics.pairs, pairs: pairs.length})
    for (const [name, tolerance] of [['coefficients', TOLERANCE], ['standardErrors', INVERSE_TOLERANCE], ['tValues', INVERSE_TOLERANCE]]) {
        report(listsClose(diagnostics[name], expected[name], tolerance), `${name} as ordinary least squares`,
            {earthEngine: diagnostics[name], javascript: expected[name]})
    }
    for (const name of ['correctionFactor', 'r2', 'rmse']) {
        report(close(diagnostics[name], expected[name]), `${name} as ordinary least squares`,
            {earthEngine: diagnostics[name], javascript: expected[name]})
    }
    const drawnFrom = [BULLOCK.constant, BULLOCK.rh5, BULLOCK.rh45, BULLOCK.rh91]
    report(diagnostics.coefficients.every((value, i) => Math.abs(value - drawnFrom[i]) <= 3 * diagnostics.standardErrors[i]),
        'recovers the model the values were drawn from', {fitted: diagnostics.coefficients, drawnFrom})
    report(Number.isFinite(diagnostics.cvRmse) && diagnostics.cvRmse > 0, 'cross-validates', {cvRmse: diagnostics.cvRmse})
    report(diagnostics.correlations.length === 3, 'correlates each pair of predictors', {correlations: diagnostics.correlations})
}

const checkFootprints = (footprints, {coefficients, correctionFactor}) => {
    const wrong = footprints.filter(({properties}) => {
        const root = rowOf(properties).reduce((sum, value, i) => sum + value * coefficients[i], 0)
        const expected = correctionFactor * Math.max(root, 0) ** 2
        return Math.abs(properties.value - expected) > TOLERANCE * Math.max(1, expected)
    })
    report(footprints.length > 0 && footprints.length <= FOOTPRINT_COUNT && wrong.length === 0,
        'values at most the footprints asked for, as the fit predicts', {footprints: footprints.length, wrong: wrong.length})
}

const checkTooFewPairs = async plots => {
    try {
        const footprints = await read(calibratedFootprints(calibrationOf(plots.slice(0, 3)), ee.Geometry.Rectangle(BOUNDS)).size(), 'too few')
        report(false, 'fails on too few pairs', {footprints})
    } catch (error) {
        report(/Chaco/.test(error.message) && /too few/.test(error.message), 'fails on too few pairs, naming the data set',
            {error: error.message})
    }
}

const PREDICTORS = DEFAULT_GEDI_CALIBRATION.model.predictors

// The predictors of a row, transformed as configured, after a constant.
const rowOf = properties => [1, ...PREDICTORS.map(({band, transform}) =>
    transform === 'SQRT' ? Math.sqrt(properties[band] + 100) : properties[band] + 100)]

const olsOf = pairs => {
    const x = pairs.map(({properties}) => rowOf(properties))
    const values = pairs.map(({properties: {value}}) => value)
    const y = values.map(Math.sqrt)
    const xtxInverse = inverse(multiply(transpose(x), x))
    const coefficients = multiply(xtxInverse, multiply(transpose(x), y.map(v => [v]))).map(([b]) => b)
    const fitted = x.map(row => row.reduce((sum, value, i) => sum + value * coefficients[i], 0))
    const variance = y.reduce((sum, v, i) => sum + (v - fitted[i]) ** 2, 0) / (pairs.length - coefficients.length)
    const standardErrors = xtxInverse.map((row, i) => Math.sqrt(row[i] * variance))
    const backTransformed = fitted.map(f => Math.max(f, 0) ** 2)
    const correctionFactor = sum(values) / sum(backTransformed)
    const errors = backTransformed.map((b, i) => b * correctionFactor - values[i])
    const mean = sum(values) / values.length
    return {
        coefficients,
        standardErrors,
        tValues: coefficients.map((b, i) => b / standardErrors[i]),
        correctionFactor,
        r2: 1 - sum(errors.map(e => e * e)) / sum(values.map(v => (v - mean) ** 2)),
        rmse: Math.sqrt(sum(errors.map(e => e * e)) / values.length)
    }
}

const transpose = matrix => matrix[0].map((_, j) => matrix.map(row => row[j]))

const multiply = (a, b) => a.map(row => b[0].map((_, j) => row.reduce((sum, value, k) => sum + value * b[k][j], 0)))

// Gauss-Jordan elimination with partial pivoting.
const inverse = matrix => {
    const n = matrix.length
    const augmented = matrix.map((row, i) => [...row, ...row.map((_, j) => i === j ? 1 : 0)])
    for (let column = 0; column < n; column++) {
        const pivot = augmented.reduce((best, row, i) =>
            i >= column && Math.abs(row[column]) > Math.abs(augmented[best][column]) ? i : best, column)
        ;[augmented[column], augmented[pivot]] = [augmented[pivot], augmented[column]]
        const divisor = augmented[column][column]
        augmented[column] = augmented[column].map(value => value / divisor)
        augmented.forEach((row, i) => {
            if (i !== column) {
                const factor = row[column]
                augmented[i] = row.map((value, j) => value - factor * augmented[column][j])
            }
        })
    }
    return augmented.map(row => row.slice(n))
}

const sum = values => values.reduce((total, value) => total + value, 0)

const distanceMetres = ([lon1, lat1], [lon2, lat2]) => {
    const toRadians = degrees => degrees * Math.PI / 180
    const dLat = toRadians(lat2 - lat1)
    const dLon = toRadians(lon2 - lon1)
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

// A linear congruential generator over [0, 1), so the noise is the same every run.
const seeded = seed => {
    let state = seed
    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296
        return state / 4294967296
    }
}

let failures = 0

const report = (passed, name, details) => {
    failures += passed ? 0 : 1
    console.info(`${passed ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(details)}`)
}

const read = (computed, description) =>
    firstValueFrom(inEEContext(SERVICE_ACCOUNT, ee.getInfo$(computed, description).pipe(timeout(READ_TIMEOUT_MS))))

main().then(() => process.exit(0)).catch(error => {
    console.error(error)
    process.exit(1)
})
