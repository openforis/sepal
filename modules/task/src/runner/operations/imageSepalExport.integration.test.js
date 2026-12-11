import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp, readdir, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, mock, test} from 'node:test'
import {promisify} from 'node:util'

const run = promisify(execFile)

// What gee's export wrote, shard by shard, and the marker its start reported.
let exported

mock.module('../workspaceExport.js', {
    exports: {
        exportToWorkspace: async ({start, downloadDir}) => {
            await start()
            const paths = exported.shards.map((_shard, index) => join(downloadDir, `p-${index}.tif`))
            for (const [index, shard] of exported.shards.entries()) {
                await writeShard(paths[index], exported.type, shard)
            }
            return {downloaded: true, downloadedPaths: paths, ...('reported' in exported && {noData: exported.reported})}
        }
    }
})

const {imageSepalExport} = await import('./imageSepalExport.js')

const originalHome = process.env.HOME
let home

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'image-sepal-gdal-'))
    process.env.HOME = home
})

afterEach(async () => {
    process.env.HOME = originalHome
    await rm(home, {recursive: true, force: true})
})

// Two shards two pixels wide, at x 0 and 4: no file covers x 2 and 3.
for (const [output, type, noData, bands, expected] of [
    ['a classification with valid class 0', 'UInt16', 65535,
        {class: [[0, null], [3, 255]]},
        {class: [0, null, null, null, 3, 255]}],
    ['a masked mosaic whose bands miss different pixels', 'Int32', -2147483648,
        {red: [[0, -32768], [null, 32767]], nir: [[null, 5], [1, -1]]},
        {red: [0, -32768, null, null, null, 32767], nir: [null, 5, null, null, 1, -1]}],
    ['a regression with zero and fractional predictions', 'Float64', -1e39,
        {regression: [[0, Math.fround(0.1)], [-1875.5, null]]},
        {regression: [0, Math.fround(0.1), null, null, -1875.5, null]}]
]) {
    test(`the VRT of ${output} keeps its values, and masks its missing pixels and the gap no file covers`, async () => {
        exported = exportOf({type, noData, bands})

        await imageSepalExport(paramsOf(Object.keys(bands)), context())

        assert.deepEqual(await pixelsOf(join(home, 'out', 'p.vrt')), Object.entries(expected))
    })
}

for (const [file, shardNoData] of [['without the marker', null], ['with another marker', 0]]) {
    test(`a file ${file} its export reported stops the VRT from being built`, async () => {
        exported = exportOf({type: 'UInt16', noData: 65535, bands: {class: [[0, null], [3, 255]]}})
        exported.shards[1].noData = shardNoData

        await assert.rejects(imageSepalExport(paramsOf(['class']), context()), /p-1\.tif declares NoData \S+, not the 65535 its export reported/)

        assert.deepEqual(await readdir(join(home, 'out')), ['p-0.tif', 'p-1.tif'])
    })
}

test('the VRT of an export whose start reports no marker, as earlier releases, is built from its files unchecked', async () => {
    exported = {type: 'UInt16', shards: exportOf({type: 'UInt16', noData: null, bands: {class: [[0, 1], [3, 255]]}}).shards}

    await imageSepalExport(paramsOf(['class']), context())

    const [[name, pixels]] = await pixelsOf(join(home, 'out', 'p.vrt'))
    assert.deepEqual([name, pixels[0], pixels[1], pixels[4], pixels[5]], ['class', 0, 1, 3, 255])
})

const exportOf = ({type, noData, bands}) => ({
    type,
    reported: noData,
    shards: [0, 1].map(shard => ({x: 4 * shard, noData, bands: Object.values(bands).map(pixels => pixels[shard])}))
})

const paramsOf = selection => ({image: {recipe: {title: 'Export'}, workspacePath: 'out', filenamePrefix: 'p', bands: {selection}}})

const context = () => ({
    sepal: {startExport: async () => ({})},
    report: () => {},
    signal: new AbortController().signal,
    sleep: async () => {},
    localProcessing: {run: work => work()}
})

// A shard one pixel high; a null pixel is missing, written as the marker, or as Earth Engine writes it unmarked.
const writeShard = (path, type, {x, noData, bands}) => python(`
from osgeo import gdal, osr
import math, struct
gdal.UseExceptions()
gdal_type, code = {'UInt16': (gdal.GDT_UInt16, 'H'), 'Int32': (gdal.GDT_Int32, 'i'), 'Float64': (gdal.GDT_Float64, 'd')}[args['type']]
noData = args['noData']
missing = noData if noData is not None else math.nan if code == 'd' else 0
srs = osr.SpatialReference()
srs.ImportFromEPSG(4326)
ds = gdal.GetDriverByName('GTiff').Create(args['path'], 2, 1, len(args['bands']), gdal_type)
ds.SetProjection(srs.ExportToWkt())
ds.SetGeoTransform((args['x'], 1, 0, 1, 0, -1))
for i, pixels in enumerate(args['bands']):
    band = ds.GetRasterBand(i + 1)
    if noData is not None:
        band.SetNoDataValue(noData)
    band.WriteRaster(0, 0, 2, 1, struct.pack('=2' + code, *(missing if p is None else p for p in pixels)))
ds = None
`, {path, type, x, noData, bands})

// Each band's name and pixels as GDAL reads them: null where masked, 'NaN' where NaN reads as valid.
const pixelsOf = async path => JSON.parse(await python(`
from osgeo import gdal
import json, math, struct
gdal.UseExceptions()
ds = gdal.Open(args['path'])
def pixels(band):
    values = struct.unpack('=%dd' % ds.RasterXSize, band.ReadRaster(buf_type=gdal.GDT_Float64))
    mask = band.GetMaskBand().ReadRaster()
    return [None if not valid else 'NaN' if math.isnan(value) else value for value, valid in zip(values, mask)]
print(json.dumps([[band.GetDescription(), pixels(band)] for band in (ds.GetRasterBand(i) for i in range(1, ds.RasterCount + 1))]))
`, {path}))

const python = async (script, args) => {
    const {stdout} = await run('python3', ['-c', `import json, sys\nargs = json.loads(sys.argv[1])\n${script}`, JSON.stringify(args)])
    return stdout
}
