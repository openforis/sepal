import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import {mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, describe, mock, test} from 'node:test'
import {isDeepStrictEqual} from 'node:util'

import {defer} from 'rxjs'

import {assertMatches} from '#sepal/testSupport/assert'

const events = []
let exportImpl
let stackImpl
let afterRename
let beforeRemove
let beforeRead

mock.module('../workspaceExport.js', {
    exports: {
        exportToWorkspace: args => exportImpl(args)
    }
})

mock.module('node:fs/promises', {
    exports: {
        ...fs,
        rename: async (from, to) => {
            await fs.rename(from, to)
            afterRename(from, to)
        },
        readFile: async (path, options) => {
            beforeRead(path)
            return fs.readFile(path, options)
        },
        rm: async (path, options) => {
            beforeRemove(path)
            await fs.rm(path, options)
        },
        rmdir: async path => {
            beforeRemove(path)
            await fs.rmdir(path)
        }
    }
})

mock.module('#sepal/terminal', {
    exports: {
        terminal$: (command, args, options) => defer(async () => {
            const event = {stack: [command, args], options}
            events.push(event)
            event.seen = await stackImpl(args)
            return {stream: 'stdout', value: ''}
        })
    }
})

const {timeSeriesExport} = await import('./timeSeriesExport.js')
const {runTask} = await import('../runTask.js')

const originalHome = process.env.HOME
let home

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'time-series-'))
    process.env.HOME = home
    events.length = 0
    stackImpl = fakeStacker
    afterRename = () => {}
    beforeRemove = () => {}
    beforeRead = () => {}
    exportImpl = async ({start, downloadDir, localProcessing: received}) => {
        const started = await start()
        events.push({download: downloadDir, localProcessing: received})
        await writeChunk(downloadDir, 'pixels')
        return {downloaded: true, ...'noData' in started && {noData: started.noData}}
    }
})

afterEach(async () => {
    process.env.HOME = originalHome
    await rm(home, {recursive: true, force: true})
})

const params = {
    description: 'series',
    image: {recipe: {model: {dates: {startDate: '2020-01-01', endDate: '2020-02-01'}}}, indicators: ['ndvi']}
}
const RANGE = {startDate: '2020-01-01', endDate: '2020-02-01'}
const RANGE_2 = {startDate: '2020-02-01', endDate: '2020-03-01'}
// Every indicator but regression and the ALOS-2 ratio is stored as signed 16-bit integers.
const SIGNED_16_BIT = ['--expected-nodata=-32769']

test('exports each tile\'s ranges with imagery into its own directory under the indicator, then stacks the tile', async () => {
    const dir = `${home}/downloads/series`
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: [RANGE, RANGE_2]}})

    await timeSeriesExport(params, context(sepal))

    assert.deepEqual(
        downloads().sort(),
        [
            `${dir}/ndvi/0/chunk-2020-01-01_2020-02-01`,
            `${dir}/ndvi/1/chunk-2020-01-01_2020-02-01`,
            `${dir}/ndvi/1/chunk-2020-02-01_2020-03-01`
        ]
    )
    assert.deepEqual(stacked(), [
        ['sepal-stack-time-series', [`${dir}/ndvi/0`, ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [`${dir}/ndvi/1`, ...SIGNED_16_BIT]]
    ])
    const stackZero = events.findIndex(({stack}) => stack?.[1][0].endsWith('/ndvi/0'))
    const firstOfTileOne = events.findIndex(({download}) => download?.includes('/1/'))
    assert.ok(stackZero < firstOfTileOne)
    assert.deepEqual(sepal.exported.map(({body}) => body.tileId), ['a', 'b', 'b'])
    assert.equal(sepal.exported[0].path, 'task/export/timeseries/chunk')
    assert.partialDeepStrictEqual(sepal.exported[0].body, {tileIndex: 0, ...RANGE})
})

test('exports and stacks each indicator of a tile in its own directory, asking for that indicator', async () => {
    const dir = `${home}/downloads/series`
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})

    await timeSeriesExport({...params, image: {...params.image, indicators: ['ndvi', 'evi']}}, context(sepal))

    assert.deepEqual(
        downloads(),
        [`${dir}/ndvi/0/chunk-2020-01-01_2020-02-01`, `${dir}/evi/0/chunk-2020-01-01_2020-02-01`]
    )
    assert.deepEqual(sepal.exported.map(({body}) => body.image.indicator), ['ndvi', 'evi'])
    assert.deepEqual(stacked(), [
        ['sepal-stack-time-series', [`${dir}/ndvi/0`, ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [`${dir}/evi/0`, ...SIGNED_16_BIT]]
    ])
})

test('a task saved with a single indicator runs again for that indicator', async () => {
    const dir = `${home}/downloads/series`
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})

    await timeSeriesExport({...params, image: {recipe: params.image.recipe, indicator: 'evi'}}, context(sepal))

    assert.deepEqual(sepal.exported.map(({body}) => body.image.indicator), ['evi'])
    assert.deepEqual(stacked().map(([, args]) => args), [[`${dir}/evi/0`, ...SIGNED_16_BIT]])
})

test('the SITS files output writes the indicators of each tile to a sits directory of that tile', async () => {
    const dir = `${home}/downloads/series`
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: [RANGE]}})

    await timeSeriesExport({...params, image: {...params.image, indicators: ['ndvi', 'evi'], additionalOutputs: ['SITS']}}, context(sepal))

    assert.deepEqual(stacked(), [
        ['sepal-stack-time-series', [`${dir}/ndvi/0`, '--band', 'ndvi', '--sits-dir', `${dir}/sits/0`, ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [`${dir}/evi/0`, '--band', 'evi', '--sits-dir', `${dir}/sits/0`, ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [`${dir}/ndvi/1`, '--band', 'ndvi', '--sits-dir', `${dir}/sits/1`, ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [`${dir}/evi/1`, '--band', 'evi', '--sits-dir', `${dir}/sits/1`, ...SIGNED_16_BIT]]
    ])
})

test('requires the wide NoData marker when stacking the ALOS-2 ratio and the signed 16-bit one for its other indicators', async () => {
    const ratio = 'ratio_HH_HV'
    const radarImage = {
        ...params.image,
        recipe: {
            model: {...params.image.recipe.model, sources: {dataSets: {ALOS_2: ['ALOS_2']}}}
        },
        indicators: ['orbit', ratio],
        additionalOutputs: ['SITS']
    }
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})
    const dir = join(home, 'downloads', 'series')

    await timeSeriesExport({...params, image: radarImage}, context(sepal))

    assert.deepEqual(stacked(), [
        ['sepal-stack-time-series', [join(dir, 'orbit', '0'), '--band', 'orbit', '--sits-dir', join(dir, 'sits', '0'), ...SIGNED_16_BIT]],
        ['sepal-stack-time-series', [
            join(dir, ratio, '0'), '--band', ratio, '--sits-dir', join(dir, 'sits', '0'), '--expected-nodata=-2147483648'
        ]]
    ])
})

for (const [collection, dataSets, indicator] of [
    ['an optical', {SENTINEL_2: ['SENTINEL_2']}, 'ndvi'],
    ['a Sentinel-1', {SENTINEL_1: ['SENTINEL_1']}, 'VH'],
    ['a Planet', {PLANET: ['NICFI']}, 'ndvi']
]) {
    test(`asks each chunk for the signed 16-bit NoData marker and requires it when stacking ${collection} indicator`, async () => {
        const image = {...params.image, recipe: {model: {...params.image.recipe.model, sources: {dataSets}}}, indicators: [indicator]}
        const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE, RANGE_2]}})
        const dir = join(home, 'downloads', 'series')

        await timeSeriesExport({...params, image}, context(sepal))

        assert.deepEqual(sepal.exported.map(({body: {opticalNoData, int16NoData, regressionNoData}}) => ({opticalNoData, int16NoData, regressionNoData})), [
            {opticalNoData: true, int16NoData: true, regressionNoData: true},
            {opticalNoData: true, int16NoData: true, regressionNoData: true}
        ])
        assert.deepEqual(stacked(), [['sepal-stack-time-series', [join(dir, indicator, '0'), ...SIGNED_16_BIT]]])
    })
}

describe('regression chunks', () => {
    const regressionImage = {
        ...params.image,
        recipe: {model: {...params.image.recipe.model, sources: {dataSets: {SENTINEL_2: ['SENTINEL_2']}, classification: 'c'}}},
        indicators: ['regression']
    }

    test('are stacked requiring the NoData marker gee reports they carry', async () => {
        const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE, RANGE_2]}, freshIndicators: ['regression'], reported: () => -1e39})

        await timeSeriesExport({...params, image: regressionImage}, context(sepal))

        assert.deepEqual(stacked().map(([, args]) => args), [[join(home, 'downloads', 'series', 'regression', '0'), '--require-floating-point', '--expected-nodata=-1e+39']])
    })

    test('are stacked without a required NoData marker where gee reports none, as earlier releases', async () => {
        const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}, freshIndicators: ['regression']})

        await timeSeriesExport({...params, image: regressionImage}, context(sepal))

        assert.deepEqual(stacked().map(([, args]) => args), [[join(home, 'downloads', 'series', 'regression', '0'), '--require-floating-point']])
    })

    test('reported with different NoData markers, as when gee is rolled back during the run, are refused before stacking or publishing', async () => {
        const reported = body => body.startDate === RANGE.startDate ? -1e39 : undefined
        const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE, RANGE_2]}, freshIndicators: ['regression'], reported})

        await assert.rejects(
            timeSeriesExport({...params, image: regressionImage}, context(sepal)),
            /different NoData markers \((-1e\+39, none|none, -1e\+39)\)/
        )

        const dir = join(home, 'downloads', 'series')
        assert.deepEqual(stacked(), [])
        assert.deepEqual(await readdir(dir), ['regression'])
        assert.deepEqual(await readdir(join(dir, 'regression')), [])
    })
})

test('reports progress per tile and chunk with the existing messages', async () => {
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: [RANGE, RANGE_2]}})
    const reports = []

    await timeSeriesExport(params, {...context(sepal), report: message => reports.push(message)})

    const keyed = reports.map(({messageKey, messageArgs}) => ({messageKey, messageArgs}))
    const missing = [
        {messageKey: 'tasks.retrieve.time_series_to_sepal.progress', messageArgs: {currentTilePercent: 50, currentTile: 2, totalTiles: 2}},
        {messageKey: 'tasks.retrieve.time_series_to_sepal.assembling', messageArgs: {currentTile: 1, totalTiles: 2}},
        {messageKey: 'tasks.retrieve.time_series_to_sepal.assembling', messageArgs: {currentTile: 2, totalTiles: 2}}
    ].filter(expected => !keyed.some(report => isDeepStrictEqual(report, expected)))
    assert.deepEqual(missing, [])
})

test('a tile without imagery is skipped, and nothing is stacked for it', async () => {
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [], b: [RANGE]}})

    await timeSeriesExport(params, context(sepal))

    assert.deepEqual(sepal.exported.map(({body}) => body.tileId), ['b'])
    assert.deepEqual(
        stacked().map(([, args]) => args),
        [[`${home}/downloads/series/ndvi/1`, ...SIGNED_16_BIT]]
    )
})

test('stacks each tile as a local processing step, and hands the chunks the same local processing', async () => {
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})

    await timeSeriesExport(params, context(sepal))

    assert.deepEqual(
        events.filter(({download}) => download).map(event => event.localProcessing),
        [localProcessing]
    )
    assertMatches(
        events
            .filter(event => event.stack || typeof event.localProcessing === 'string')
            .map(({stack, ...event}) => stack ? {stack: [stack[0], stack[1].map(published)]} : event),
        [
            {localProcessing: 'begins'},
            {stack: ['sepal-stack-time-series', [`${home}/downloads/series/ndvi/0`, ...SIGNED_16_BIT]]},
            {localProcessing: 'ends'}
        ]
    )
})

test('the tile directory reaches the stacker as one argument, not through a shell', async () => {
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})

    await timeSeriesExport({...params, description: 'my series; touch x'}, context(sepal))

    const [stackEvent] = events.filter(({stack}) => stack)
    assert.deepEqual(stacked(), [['sepal-stack-time-series', [`${home}/downloads/my series; touch x/ndvi/0`, ...SIGNED_16_BIT]]])
    assert.deepEqual(stackEvent.options, {shell: false})
})

test('one failed chunk cancels the chunks still running and fails the export', async () => {
    const aborted = []
    exportImpl = async ({start, downloadDir, signal}) => {
        await start()
        if (downloadDir.includes('2020-01-01')) {
            throw new Error('chunk failed')
        }
        await new Promise(resolve => signal.addEventListener('abort', resolve))
        aborted.push(downloadDir)
        return {downloaded: false}
    }
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE, RANGE_2, {startDate: '2020-03-01', endDate: '2020-04-01'}]}})

    await assert.rejects(timeSeriesExport(params, context(sepal)), /chunk failed/)

    assert.equal(aborted.length, 2)
    assert.deepEqual(events.filter(({stack}) => stack), [])
})

test('reserves a fresh regression indicator directory and requests floating chunk validation without restricting native indicators', async () => {
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}, freshIndicators: ['regression']})
    await mkdir(`${home}/downloads/series/ndvi`, {recursive: true})
    await writeFile(`${home}/downloads/series/ndvi/existing`, 'native data')

    await timeSeriesExport({...params, image: {...params.image, indicators: ['ndvi', 'regression']}}, context(sepal))

    assert.deepEqual(sepal.exported.map(({body}) => body.regressionDestinationChecked), [false, true])
    assert.deepEqual(stacked().map(([, args]) => args), [
        [`${home}/downloads/series/ndvi/0`, ...SIGNED_16_BIT],
        [`${home}/downloads/series/regression/0`, '--require-floating-point']
    ])
    assert.equal(await readFile(`${home}/downloads/series/ndvi/existing`, 'utf8'), 'native data')
})

test('refuses existing regression chunks before any export or stack and preserves their files', async () => {
    const dir = `${home}/downloads/series/regression`
    await mkdir(`${dir}/0/chunk-old`, {recursive: true})
    await writeFile(`${dir}/0/chunk-old/value.tif`, 'old pixels')
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}, freshIndicators: ['regression']})

    await assert.rejects(timeSeriesExport({...params, regressionDestinationChecked: true}, context(sepal)), /fresh destination/)

    assert.deepEqual(sepal.exported, [])
    assert.deepEqual(events.filter(event => event.stack), [])
    assert.equal(await readFile(`${dir}/0/chunk-old/value.tif`, 'utf8'), 'old pixels')
})

test('two regression downloads cannot reserve the same destination', async () => {
    const sepal = fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}, freshIndicators: ['regression']})

    const results = await Promise.allSettled([timeSeriesExport(params, context(sepal)), timeSeriesExport(params, context(sepal))])

    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    assert.match(results.find(result => result.status === 'rejected').reason.message, /fresh destination/)
})

test('stacks in a private folder of the destination and publishes it once every tile is stacked', async () => {
    const dir = `${home}/downloads/series`
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: [RANGE]}})
    let destinationWhileStacking
    exportImpl = async ({start, downloadDir}) => {
        await start()
        await writeChunk(downloadDir, 'pixels')
        destinationWhileStacking ??= await readdir(dir)
        return {downloaded: true}
    }

    await timeSeriesExport(params, context(sepal))

    const [stackDir] = events.find(({stack}) => stack).stack[1]
    assert.match(stackDir, /\/\.time-series-staging-[^/]+\/ndvi\/0$/)
    assert.ok(stackDir.startsWith(`${dir}/`))
    assert.deepEqual(destinationWhileStacking.filter(name => !name.startsWith('.time-series-staging-')), [])
    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/1`), {'chunk-2020-01-01_2020-02-01': 'pixels'})
})

test('a run to a reused destination stacks only its own chunks, and keeps the folders it replaces in a backup', async () => {
    const dir = `${home}/downloads/series`
    const sitsParams = {...params, image: {...params.image, additionalOutputs: ['SITS']}}
    await run(sitsParams, {ranges: [RANGE, RANGE_2], pixels: 'first'})
    await writeFile(`${dir}/ndvi/0/notes.txt`, 'added by the user')

    await run(sitsParams, {ranges: [RANGE], pixels: 'second'})

    const own = {'chunk-2020-01-01_2020-02-01': 'second'}
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), own)
    assert.deepEqual(await readdir(`${dir}/ndvi/0`), ['chunk-2020-01-01_2020-02-01', 'stack.vrt'])
    assert.deepEqual(JSON.parse(await readFile(`${dir}/sits/0/ndvi.vrt`, 'utf8')), own)
    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual((await readdir(dir)).sort(), ['ndvi', backup, 'sits'].sort())
    assert.deepEqual(await stackOf(`${dir}/${backup}/ndvi/0`), {
        'chunk-2020-01-01_2020-02-01': 'first',
        'chunk-2020-02-01_2020-03-01': 'first'
    })
    assert.equal(await readFile(`${dir}/${backup}/ndvi/0/notes.txt`, 'utf8'), 'added by the user')
    assert.deepEqual(await readdir(`${dir}/${backup}/sits/0`), ['ndvi.vrt'])
})

test('a tile without imagery in a rerun leaves no earlier stack in its place', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first', tileIds: ['a', 'b']})

    await timeSeriesExport(params, {
        ...contextFor({ranges: [RANGE], pixels: 'second', tileIds: ['a', 'b']}),
        sepal: fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: []}})
    })

    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await readdir(`${dir}/ndvi`), ['0'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'second'})
    assert.deepEqual(await stackOf(`${dir}/${backup}/ndvi/1`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a run in which no tile has imagery fails with the no-images message and leaves the previous export', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first', tileIds: ['a', 'b']})

    const result = await runTask({task: {operation: 'timeseries.download', params}, operations: {'timeseries.download': timeSeriesExport}, ...contextFor({ranges: [], pixels: 'second', tileIds: ['a', 'b']})})

    assert.equal(result.state, 'FAILED')
    assert.equal(result.statusDescription.messageKey, 'process.mosaic.error.noImages')
    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
    assert.deepEqual(await stackOf(`${dir}/ndvi/1`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a rerun with fewer tiles moves the earlier tiles beyond them to the backup', async () => {
    const dir = `${home}/downloads/series`
    const sitsParams = {...params, image: {...params.image, additionalOutputs: ['SITS']}}
    await run(sitsParams, {ranges: [RANGE], pixels: 'first', tileIds: ['a', 'b']})

    await run(sitsParams, {ranges: [RANGE], pixels: 'second', tileIds: ['a']})

    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await readdir(`${dir}/ndvi`), ['0'])
    assert.deepEqual(await readdir(`${dir}/sits`), ['0'])
    assert.deepEqual(await stackOf(`${dir}/${backup}/ndvi/1`), {'chunk-2020-01-01_2020-02-01': 'first'})
    assert.deepEqual(await readdir(`${dir}/${backup}/sits/1`), ['ndvi.vrt'])
})

test('a run whose stacker fails publishes nothing', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    stackImpl = async () => {
        throw new Error('sepal-stack-time-series')
    }

    await assert.rejects(run(params, {ranges: [RANGE], pixels: 'second'}), /sepal-stack-time-series/)

    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a run canceled while publishing moves every folder back and does not complete', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first', tileIds: ['a', 'b']})
    const cancel = new AbortController()
    afterRename = (from, to) => {
        if (from.includes('/.time-series-staging-') && to.startsWith(`${dir}/ndvi/`)) {
            cancel.abort()
        }
    }

    const result = await run(params, {ranges: [RANGE], pixels: 'second', tileIds: ['a', 'b'], signal: cancel.signal})

    assert.deepEqual(result, {completed: false})
    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
    assert.deepEqual(await stackOf(`${dir}/ndvi/1`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a published run completes', async () => {
    assert.deepEqual(await run(params, {ranges: [RANGE], pixels: 'pixels'}), {completed: true})
})

test('a run that cannot remove its staging folder once published still completes', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    beforeRemove = failOn('/.time-series-staging-')

    const result = await runTask({task: {operation: 'timeseries.download', params}, operations: {'timeseries.download': timeSeriesExport}, ...contextFor({ranges: [RANGE], pixels: 'second'})})

    assert.equal(result.state, 'COMPLETED')
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'second'})
    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await stackOf(`${dir}/${backup}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a run that cannot release its publication lock once published still completes', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    beforeRemove = failOn('/.time-series-publishing')

    const result = await runTask({task: {operation: 'timeseries.download', params}, operations: {'timeseries.download': timeSeriesExport}, ...contextFor({ranges: [RANGE], pixels: 'second'})})

    assert.equal(result.state, 'COMPLETED')
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'second'})
    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    assert.deepEqual(await stackOf(`${dir}/${backup}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('a SITS file that cannot be read stops publication before any folder moves', async () => {
    const dir = `${home}/downloads/series`
    await run({...params, image: {...params.image, indicators: ['ndvi', 'evi'], additionalOutputs: ['SITS']}}, {ranges: [RANGE], pixels: 'first'})
    const sitsFile = `${dir}/sits/0/SEPAL_chip_EVI_2020-01-10.vrt`
    await writeFile(sitsFile, '<SourceFilename relativeToVRT="1">../../evi/0/tile-chip/stack.vrt</SourceFilename>')
    beforeRead = path => {
        if (path === sitsFile) {
            throw Object.assign(new Error(`EIO: ${path}`), {code: 'EIO'})
        }
    }

    await assert.rejects(run({...params, image: {...params.image, additionalOutputs: ['SITS']}}, {ranges: [RANGE], pixels: 'second'}), {code: 'EIO'})

    assert.deepEqual((await readdir(dir)).sort(), ['evi', 'ndvi', 'sits'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
    assert.deepEqual(await stackOf(`${dir}/evi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
    assert.ok((await readdir(`${dir}/sits/0`)).includes('SEPAL_chip_EVI_2020-01-10.vrt'))
})

test('a failed run leaves the previous export as it was and no staging behind', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE, RANGE_2], pixels: 'first'})
    exportImpl = async ({start, downloadDir}) => {
        await start()
        await writeChunk(downloadDir, 'second')
        if (downloadDir.includes(RANGE_2.startDate)) {
            throw new Error('chunk failed')
        }
        return {downloaded: true}
    }

    await assert.rejects(
        timeSeriesExport(params, context(fakeSepal({tileIds: ['a', 'b'], ranges: {a: [RANGE], b: [RANGE_2]}}))),
        /chunk failed/
    )

    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await readdir(`${dir}/ndvi`), ['0'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {
        'chunk-2020-01-01_2020-02-01': 'first',
        'chunk-2020-02-01_2020-03-01': 'first'
    })
})

test('a run canceled before any tile with imagery is planned is canceled, not failed for want of imagery', async () => {
    const cancel = new AbortController()
    const sepal = fakeSepal({tileIds: ['a', 'b'], ranges: {a: [], b: [RANGE]}})
    const plan = sepal.gee
    sepal.gee = async (path, body) => {
        const answer = await plan(path, body)
        if (path === 'task/timeseries/chunks') {
            cancel.abort()
        }
        return answer
    }

    const result = await timeSeriesExport(params, {...context(sepal), signal: cancel.signal})

    assert.deepEqual(result, {completed: false})
})

test('a canceled run publishes nothing and leaves no staging behind', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    const cancel = new AbortController()
    exportImpl = async ({start, downloadDir}) => {
        await start()
        await writeChunk(downloadDir, 'second')
        cancel.abort()
        return {downloaded: false}
    }

    await timeSeriesExport(params, {...context(fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})), signal: cancel.signal})

    assert.deepEqual(await readdir(dir), ['ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('overlapping runs to one destination each stack only their own chunks, and one replaces the other', async () => {
    const dir = `${home}/downloads/series`
    const runs = new Map()
    let downloads = 0
    let bothDownloading
    const bothStarted = new Promise(resolve => bothDownloading = resolve)
    exportImpl = async ({start, downloadDir}) => {
        await start()
        const staging = downloadDir.match(/.*\/\.time-series-staging-[^/]+/)[0]
        runs.set(staging, runs.get(staging) ?? `run ${runs.size + 1}`)
        await writeChunk(downloadDir, runs.get(staging))
        if (++downloads === 2) {
            bothDownloading()
        }
        await bothStarted
        return {downloaded: true}
    }
    const sepal = () => fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})

    await Promise.all([timeSeriesExport(params, context(sepal())), timeSeriesExport(params, context(sepal()))])

    assert.equal(runs.size, 2)
    assert.deepEqual(events.filter(({stack}) => stack).map(({seen}) => Object.values(seen)).sort(), [['run 1'], ['run 2']])
    const [backup] = (await readdir(dir)).filter(name => name.startsWith('replaced-'))
    const published = Object.values(await stackOf(`${dir}/ndvi/0`))
    const replaced = Object.values(await stackOf(`${dir}/${backup}/ndvi/0`))
    assert.deepEqual([...published, ...replaced].sort(), ['run 1', 'run 2'])
})

test('waits for another run to finish publishing to the destination', async () => {
    const dir = `${home}/downloads/series`
    await mkdir(`${dir}/.time-series-publishing`, {recursive: true})
    const waited = []
    const sleep = async ms => {
        waited.push(ms)
        await rm(`${dir}/.time-series-publishing`, {recursive: true})
    }

    await timeSeriesExport(params, {...context(fakeSepal({tileIds: ['a'], ranges: {a: [RANGE]}})), sleep})

    assert.equal(waited.length, 1)
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'pixels'})
})

test('refuses to publish while a publication lock is over a minute old, leaving the previous export', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    const lock = `${dir}/.time-series-publishing`
    await mkdir(lock)
    const old = new Date(Date.now() - 2 * 60 * 1000)
    await utimes(lock, old, old)

    await assert.rejects(run(params, {ranges: [RANGE], pixels: 'second'}), /remove .*\.time-series-publishing/)

    assert.deepEqual((await readdir(dir)).sort(), ['.time-series-publishing', 'ndvi'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

test('moves the replaced folders back when a folder cannot be published', async () => {
    const dir = `${home}/downloads/series`
    await run(params, {ranges: [RANGE], pixels: 'first'})
    await writeFile(`${dir}/sits`, 'a file where the sits folder goes')

    await assert.rejects(run({...params, image: {...params.image, additionalOutputs: ['SITS']}}, {ranges: [RANGE], pixels: 'second'}), {code: 'ENOTDIR'})

    assert.deepEqual((await readdir(dir)).sort(), ['ndvi', 'sits'])
    assert.deepEqual(await stackOf(`${dir}/ndvi/0`), {'chunk-2020-01-01_2020-02-01': 'first'})
})

// A chunk's start reports the NoData marker reported(body) answers, none where that is undefined, as gee did before it
// reported them.
const fakeSepal = ({tileIds, ranges, freshIndicators, reported = () => undefined}) => {
    const exported = []
    return {
        exported,
        gee: async (path, body) => {
            if (path === 'task/timeseries/tiles') {
                return {tileIds, ...(freshIndicators && {freshIndicators})}
            }
            if (path === 'task/timeseries/chunks') {
                return {dateRanges: ranges[body.tileId]}
            }
            throw new Error(`unexpected ${path}`)
        },
        startExport: async (path, body) => {
            exported.push({path, body})
            const noData = reported(body)
            return {eeTaskId: 'T', destination: {}, ...noData !== undefined && {noData}}
        }
    }
}

const run = (params, options) => timeSeriesExport(params, contextFor(options))

// A context whose every tile exports the given ranges, writing the given pixels.
const contextFor = ({ranges, pixels, tileIds = ['a'], signal}) => {
    exportImpl = async ({start, downloadDir}) => {
        await start()
        await writeChunk(downloadDir, pixels)
        return {downloaded: true}
    }
    const sepal = fakeSepal({tileIds, ranges: Object.fromEntries(tileIds.map(tileId => [tileId, ranges]))})
    return {...context(sepal), ...(signal && {signal})}
}

const failOn = fragment => path => {
    if (path.includes(fragment)) {
        throw Object.assign(new Error(`EBUSY: ${path}`), {code: 'EBUSY'})
    }
}

const writeChunk = async (dir, pixels) => {
    await mkdir(dir, {recursive: true})
    await writeFile(join(dir, 'chunk.tif'), pixels)
}

// Stands in for sepal-stack-time-series: records the chunks it finds in the folder it stacks.
const fakeStacker = async ([dir, ...options]) => {
    const seen = await chunksIn(dir)
    await writeFile(join(dir, 'stack.vrt'), JSON.stringify(seen))
    const sitsDir = options[options.indexOf('--sits-dir') + 1]
    if (options.includes('--sits-dir')) {
        await mkdir(sitsDir, {recursive: true})
        await writeFile(join(sitsDir, `${options[options.indexOf('--band') + 1]}.vrt`), JSON.stringify(seen))
    }
    return seen
}

const chunksIn = async dir => {
    const chunks = (await readdir(dir)).filter(name => name.startsWith('chunk-')).sort()
    return Object.fromEntries(await Promise.all(chunks.map(async chunk => [chunk, await readFile(join(dir, chunk, 'chunk.tif'), 'utf8')])))
}

const stackOf = async dir => JSON.parse(await readFile(join(dir, 'stack.vrt'), 'utf8'))

const published = path => path.replace(/\/\.time-series-staging-[^/]+/, '')

const stacked = () => events.filter(({stack}) => stack).map(({stack: [command, args]}) => [command, args.map(published)])

const downloads = () => events.filter(({download}) => download).map(({download}) => published(download))

const localProcessing = {
    run: async work => {
        events.push({localProcessing: 'begins'})
        try {
            return await work()
        } finally {
            events.push({localProcessing: 'ends'})
        }
    }
}

const context = sepal => ({sepal, report: () => {}, signal: new AbortController().signal, sleep: async () => {}, localProcessing})
