import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {delimiter, join} from 'node:path'
import {after, afterEach, beforeEach, mock, test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const run = promisify(execFile)

let chunkDates

mock.module('../workspaceExport.js', {
    exports: {
        exportToWorkspace: async ({start, downloadDir}) => {
            const {body} = await start()
            const chunk = chunkDates[`${body.startDate}_${body.endDate}`][body.image.indicator]
            const path = join(downloadDir, `series_${body.tileIndex}_${body.startDate}_${body.endDate}.tif`)
            await (chunk.observations
                ? writeObservations(path, chunk.observations, 'noData' in chunk ? chunk.noData : exportedNoData(body))
                : writeChunk(path, chunk.dates, chunk.value, exportedNoData(body)))
            return {downloaded: true, ...('reported' in chunk && {noData: chunk.reported})}
        }
    }
})

const {timeSeriesExport} = await import('./timeSeriesExport.js')
const {timeSeriesChunkNoData} = await import('#sepal/recipe/timeSeriesChunkNoData')

// In dev-env the stacker is run from the repository; the task image installs it on the PATH.
const repositoryStacker = fileURLToPath(new URL('../../../../../lib/python/shared/stack_time_series.py', import.meta.url))
const originalPath = process.env.PATH
const bin = await mkdtemp(join(tmpdir(), 'stacker-bin-'))
if (existsSync(repositoryStacker)) {
    await symlink(repositoryStacker, join(bin, 'sepal-stack-time-series'))
    process.env.PATH = `${bin}${delimiter}${originalPath}`
}

const originalHome = process.env.HOME
let home

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'time-series-gdal-'))
    process.env.HOME = home
})

afterEach(async () => {
    process.env.HOME = originalHome
    await rm(home, {recursive: true, force: true})
})

after(async () => {
    process.env.PATH = originalPath
    await rm(bin, {recursive: true, force: true})
})

const JANUARY = '2020-01-01_2020-02-01'
const FEBRUARY = '2020-02-01_2020-03-01'

test('a rerun to the same destination stacks and writes SITS files of its own dates and pixels only, readable once moved', async () => {
    const dir = join(home, 'downloads', 'series')
    chunkDates = {[JANUARY]: {ndvi: {dates: ['2020-01-10'], value: 101}}, [FEBRUARY]: {ndvi: {dates: ['2020-02-10'], value: 201}}}
    await timeSeriesExport(params, context(fakeSepal([JANUARY, FEBRUARY])))
    chunkDates = {[JANUARY]: {ndvi: {dates: ['2020-01-05', '2020-01-20'], value: 501}}}

    await timeSeriesExport(params, context(fakeSepal([JANUARY])))

    const second = [['2020-01-05', 501], ['2020-01-20', 502]]
    assert.deepEqual(await readFile(join(dir, 'ndvi', '0', 'dates.csv'), 'utf8'), '2020-01-05\n2020-01-20\n')
    assert.deepEqual(await bandsOf(join(dir, 'ndvi', '0', 'stack.vrt')), second)
    assert.deepEqual(await sitsOf(join(dir, 'sits', '0')), second)
    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    const first = [['2020-01-10', 101], ['2020-02-10', 201]]
    assert.deepEqual(await bandsOf(join(dir, backup, 'ndvi', '0', 'stack.vrt')), first)
    assert.deepEqual(await sitsOf(join(dir, backup, 'sits', '0')), first)

    const moved = join(home, 'moved')
    await rename(dir, moved)

    assert.deepEqual(await bandsOf(join(moved, 'ndvi', '0', 'stack.vrt')), second)
    assert.deepEqual(await sitsOf(join(moved, 'sits', '0')), second)
    assert.deepEqual(await bandsOf(join(moved, backup, 'ndvi', '0', 'stack.vrt')), first)
})

test('a rerun of fewer indicators keeps the replaced SITS files readable in the backup', async () => {
    const dir = join(home, 'downloads', 'series')
    chunkDates = {[JANUARY]: {ndvi: {dates: ['2020-01-10'], value: 101}, evi: {dates: ['2020-01-10'], value: 301}}}
    await timeSeriesExport({...params, image: {...params.image, indicators: ['ndvi', 'evi']}}, context(fakeSepal([JANUARY])))
    chunkDates = {[JANUARY]: {ndvi: {dates: ['2020-01-05'], value: 501}}}

    await timeSeriesExport(params, context(fakeSepal([JANUARY])))

    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await sitsOf(join(dir, 'sits', '0')), [['2020-01-05', 501]])
    assert.deepEqual(await readdir(join(dir, 'sits', '0')), ['SEPAL_0000000000-0000000000_NDVI_2020-01-05.vrt'])
    assert.deepEqual(await readdir(join(dir, 'evi')), [])
    assert.deepEqual(await sitsOf(join(dir, backup, 'sits', '0'), 'EVI'), [['2020-01-10', 301]])
    assert.deepEqual(await sitsOf(join(dir, backup, 'sits', '0'), 'NDVI'), [['2020-01-10', 101]])
})

test('a damaged SITS file does not keep the other files of its band from reading their stacks in the backup', async () => {
    const dir = join(home, 'downloads', 'series')
    const dates = ['2020-01-10', '2020-01-20']
    chunkDates = {[JANUARY]: {ndvi: {dates, value: 101}, evi: {dates, value: 301}}}
    await timeSeriesExport({...params, image: {...params.image, indicators: ['ndvi', 'evi']}}, context(fakeSepal([JANUARY])))
    await writeFile(join(dir, 'sits', '0', 'SEPAL_0000000000-0000000000_EVI_2020-01-10.vrt'), '')
    chunkDates = {[JANUARY]: {ndvi: {dates: ['2020-01-05'], value: 501}}}

    await timeSeriesExport(params, context(fakeSepal([JANUARY])))

    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await readdir(join(dir, 'evi')), [])
    assert.deepEqual(await bandsOf(join(dir, backup, 'sits', '0', 'SEPAL_0000000000-0000000000_EVI_2020-01-20.vrt')), [['2020-01-20', 302]])
})

for (const [collection, dataSets, indicator] of [
    ['optical', {SENTINEL_2: ['SENTINEL_2']}, 'ndvi'],
    ['Sentinel-1', {SENTINEL_1: ['SENTINEL_1']}, 'VV'],
    ['Planet', {PLANET: ['NICFI']}, 'ndvi'],
    ['ALOS-2 non-ratio', {ALOS_2: ['ALOS_2']}, 'HH']
]) {
    test(`${collection} exports keep valid zeros, signed 16-bit endpoints and fractional medians, and mask the pixels each date misses, in every stack and SITS file`, async () => {
        const dir = join(home, 'downloads', 'series')
        const observations = [
            ['2020-01-10', [0, -32768, 32767, 1.5, null, 7]],
            ['2020-01-20', [null, -0.5, 0, 32767, 12, -32768]]
        ]
        chunkDates = {[JANUARY]: {[indicator]: {observations}}}

        await timeSeriesExport(exportOf(dataSets, indicator), context(fakeSepal([JANUARY])))

        assert.deepEqual(await pixelsOf(join(dir, indicator, '0', 'tile-0000000000-0000000000', 'stack.vrt')), observations)
        assert.deepEqual(await pixelsOf(join(dir, indicator, '0', 'stack.vrt')), observations)
        assert.deepEqual(await sitsOf(join(dir, 'sits', '0'), indicator.toUpperCase(), pixelsOf), observations)
    })

    for (const [marker, noData] of [['no NoData marker', null], ['another NoData marker', -2147483648]]) {
        test(`${collection} chunks exported with ${marker} stop publication`, async () => {
            const dir = join(home, 'downloads', 'series')
            chunkDates = {[JANUARY]: {[indicator]: {observations: [['2020-01-10', [0, 1, 2, 3, null, 5]]], noData}}}

            await assert.rejects(timeSeriesExport(exportOf(dataSets, indicator), context(fakeSepal([JANUARY]))), /sepal-stack-time-series/)

            assert.deepEqual(await readdir(dir), [])
        })
    }
}

// gee marks a regression chunk from its band types (geoTiff.js): Float32 predictions widened to double, missing pixels
// below every Float32, and reports that marker.
const REGRESSION = -1e39
const CLASSIFIED = {LANDSAT: ['LANDSAT_8']}

test('regression exports keep valid zeros and fractional predictions, and mask the pixels each date misses, in every stack and SITS file', async () => {
    const dir = join(home, 'downloads', 'series')
    const observations = [
        ['2020-01-10', [0, Math.fround(0.1), -1875.5, null, 40000.75, 7]],
        ['2020-01-20', [null, 0, 0.125, -3.5, null, -0.25]]
    ]
    chunkDates = {[JANUARY]: {regression: {observations, noData: REGRESSION, reported: REGRESSION}}}

    await timeSeriesExport(exportOf(CLASSIFIED, 'regression'), context(fakeSepal([JANUARY], ['regression'])))

    assert.deepEqual(await pixelsOf(join(dir, 'regression', '0', 'tile-0000000000-0000000000', 'stack.vrt')), observations)
    assert.deepEqual(await pixelsOf(join(dir, 'regression', '0', 'stack.vrt')), observations)
    assert.deepEqual(await sitsOf(join(dir, 'sits', '0'), 'REGRESSION', pixelsOf), observations)
})

for (const [marker, noData] of [['no NoData marker', null], ['another NoData marker', -32769]]) {
    test(`regression chunks written with ${marker}, not the one their export reported, stop publication`, async () => {
        const dir = join(home, 'downloads', 'series')
        chunkDates = {[JANUARY]: {regression: {observations: [['2020-01-10', [0, 0.5, 2, 3, null, 5]]], noData, reported: REGRESSION}}}

        await assert.rejects(
            timeSeriesExport(exportOf(CLASSIFIED, 'regression'), context(fakeSepal([JANUARY], ['regression']))),
            /sepal-stack-time-series/
        )

        assert.deepEqual(await readdir(dir), ['regression'])
        assert.deepEqual(await readdir(join(dir, 'regression')), [])
    })
}

const params = {
    description: 'series',
    image: {
        recipe: {model: {dates: {startDate: '2020-01-01', endDate: '2020-03-01'}}},
        indicators: ['ndvi'],
        additionalOutputs: ['SITS']
    }
}

const exportOf = (dataSets, indicator) => ({
    ...params,
    image: {...params.image, recipe: {model: {...params.image.recipe.model, sources: {dataSets}}}, indicators: [indicator]}
})

const fakeSepal = (ranges, freshIndicators) => ({
    gee: async path => path === 'task/timeseries/tiles'
        ? {tileIds: ['a'], ...freshIndicators && {freshIndicators}}
        : {dateRanges: ranges.map(range => ({startDate: range.slice(0, 10), endDate: range.slice(11)}))},
    startExport: async (_path, body) => ({body})
})

const context = sepal => ({sepal, report: () => {}, signal: new AbortController().signal, localProcessing: {run: work => work()}})

const sitsOf = async (sitsDir, band = 'NDVI', read = bandsOf) => {
    const files = (await readdir(sitsDir)).filter(file => file.includes(`_${band}_`)).sort()
    return Promise.all(files.map(async file => {
        assert.match(file, /^SEPAL_0000000000-0000000000_[A-Z]+_\d{4}-\d{2}-\d{2}\.vrt$/)
        const [band] = await read(join(sitsDir, file))
        return band
    }))
}

// Earth Engine writes a chunk's missing pixels as the NoData marker gee asks for, or as NaN with no marker.
const exportedNoData = ({image: {recipe, indicator}, opticalNoData, int16NoData}) =>
    timeSeriesChunkNoData({dataSets: recipe.model.sources?.dataSets, indicator, opticalNoData, int16NoData}) ?? null

// A 3 x 2 Float64 chunk, one band per date; a null pixel is missing.
const writeObservations = async (path, observations, noData) => {
    await mkdir(join(path, '..'), {recursive: true})
    await python(`
from osgeo import gdal, osr
import math, struct
gdal.UseExceptions()
srs = osr.SpatialReference()
srs.ImportFromEPSG(4326)
noData = args['noData']
missing = math.nan if noData is None else noData
ds = gdal.GetDriverByName('GTiff').Create(args['path'], 3, 2, len(args['observations']), gdal.GDT_Float64)
ds.SetProjection(srs.ExportToWkt())
ds.SetGeoTransform((0, 1, 0, 2, 0, -1))
for i, (date, pixels) in enumerate(args['observations']):
    band = ds.GetRasterBand(i + 1)
    band.SetDescription(date)
    if noData is not None:
        band.SetNoDataValue(noData)
    band.WriteRaster(0, 0, 3, 2, struct.pack('=6d', *(missing if p is None else p for p in pixels)))
ds = None
`, {path, observations, noData})
}

// Each band's pixels as GDAL reads them: null where masked, 'NaN' where NaN reads as valid.
const pixelsOf = async path => JSON.parse(await python(`
from osgeo import gdal
import json, math, struct
gdal.UseExceptions()
ds = gdal.Open(args['path'])
def pixels(band):
    values = struct.unpack('=6d', band.ReadRaster(buf_type=gdal.GDT_Float64))
    mask = band.GetMaskBand().ReadRaster()
    return [None if not valid else 'NaN' if math.isnan(value) else value for value, valid in zip(values, mask)]
print(json.dumps([[band.GetDescription(), pixels(band)] for band in (ds.GetRasterBand(i) for i in range(1, ds.RasterCount + 1))]))
`, {path}))

// Band n of a 2 x 2 Float64 chunk written with value v holds v + n - 1.
const writeChunk = async (path, dates, value, noData) => {
    await mkdir(join(path, '..'), {recursive: true})
    await python(`
from osgeo import gdal, osr
import struct
gdal.UseExceptions()
srs = osr.SpatialReference()
srs.ImportFromEPSG(4326)
ds = gdal.GetDriverByName('GTiff').Create(args['path'], 2, 2, len(args['dates']), gdal.GDT_Float64)
ds.SetProjection(srs.ExportToWkt())
ds.SetGeoTransform((0, 1, 0, 2, 0, -1))
for i, date in enumerate(args['dates']):
    band = ds.GetRasterBand(i + 1)
    band.SetDescription(date)
    if args['noData'] is not None:
        band.SetNoDataValue(args['noData'])
    band.WriteRaster(0, 0, 2, 2, struct.pack('=4d', *(args['value'] + i,) * 4))
ds = None
`, {path, dates, value, noData})
}

const bandsOf = async path => JSON.parse(await python(`
from osgeo import gdal
import json, struct
gdal.UseExceptions()
ds = gdal.Open(args['path'])
bands = [ds.GetRasterBand(i) for i in range(1, ds.RasterCount + 1)]
print(json.dumps([[band.GetDescription(), *set(struct.unpack('=4H', band.ReadRaster(buf_type=gdal.GDT_UInt16)))] for band in bands]))
`, {path}))

const python = async (script, args) => {
    const {stdout} = await run('python3', ['-c', `import json, sys\nargs = json.loads(sys.argv[1])\n${script}`, JSON.stringify(args)])
    return stdout
}
