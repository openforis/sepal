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
            const {dates, value} = chunkDates[`${body.startDate}_${body.endDate}`][body.image.indicator]
            await writeChunk(join(downloadDir, `series_${body.tileIndex}_${body.startDate}_${body.endDate}.tif`), dates, value)
            return {downloaded: true}
        }
    }
})

const {timeSeriesExport} = await import('./timeSeriesExport.js')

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

const params = {
    description: 'series',
    image: {
        recipe: {model: {dates: {startDate: '2020-01-01', endDate: '2020-03-01'}}},
        indicators: ['ndvi'],
        additionalOutputs: ['SITS']
    }
}

const fakeSepal = ranges => ({
    gee: async path => path === 'task/timeseries/tiles'
        ? {tileIds: ['a']}
        : {dateRanges: ranges.map(range => ({startDate: range.slice(0, 10), endDate: range.slice(11)}))},
    startExport: async (_path, body) => ({body})
})

const context = sepal => ({sepal, report: () => {}, signal: new AbortController().signal, localProcessing: {run: work => work()}})

const sitsOf = async (sitsDir, band = 'NDVI') => {
    const files = (await readdir(sitsDir)).filter(file => file.includes(`_${band}_`)).sort()
    return Promise.all(files.map(async file => {
        assert.match(file, /^SEPAL_0000000000-0000000000_[A-Z]+_\d{4}-\d{2}-\d{2}\.vrt$/)
        const [band] = await bandsOf(join(sitsDir, file))
        return band
    }))
}

// Band n of a chunk written with value v holds v + n - 1.
const writeChunk = async (path, dates, value) => {
    await mkdir(join(path, '..'), {recursive: true})
    await python(`
from osgeo import gdal, osr
import struct
gdal.UseExceptions()
srs = osr.SpatialReference()
srs.ImportFromEPSG(4326)
ds = gdal.GetDriverByName('GTiff').Create(args['path'], 2, 2, len(args['dates']), gdal.GDT_UInt16)
ds.SetProjection(srs.ExportToWkt())
ds.SetGeoTransform((0, 1, 0, 2, 0, -1))
for i, date in enumerate(args['dates']):
    band = ds.GetRasterBand(i + 1)
    band.SetDescription(date)
    band.WriteRaster(0, 0, 2, 2, struct.pack('=4H', *(args['value'] + i,) * 4))
ds = None
`, {path, dates, value})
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
