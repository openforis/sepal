import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {addHistograms, bucketIndex, CORES_EDGES, percentileEdge} from './usageBuckets.js'

// A bucket counts the values up to and including its edge, so a reading exactly on an edge belongs
// to the bucket that edge closes, and anything past the last edge lands in the overflow slot.

describe('bucketIndex', () => {
    test('places a value on an edge in the bucket that edge closes', () => {
        assert.equal(bucketIndex(0.1, CORES_EDGES), 0)
    })

    test('places a value just past an edge in the next bucket', () => {
        assert.equal(bucketIndex(0.11, CORES_EDGES), 1)
    })

    test('places a value past the last edge in the overflow slot', () => {
        assert.equal(bucketIndex(200, CORES_EDGES), CORES_EDGES.length)
    })
})

describe('percentileEdge', () => {
    test('reads the quantile over the counted minutes only, when the first bucket is skipped', () => {
        const hist = histogramOf({0: 98, [bucketIndex(16, CORES_EDGES)]: 2})

        assert.equal(percentileEdge(hist, CORES_EDGES, 0.95, {skipFirst: true}), 16)
    })

    test('reads the quantile over every minute otherwise', () => {
        const hist = histogramOf({0: 98, [bucketIndex(16, CORES_EDGES)]: 2})

        assert.equal(percentileEdge(hist, CORES_EDGES, 0.95), 0.1)
    })

    test('reports the last edge for minutes in the overflow slot', () => {
        const hist = histogramOf({[CORES_EDGES.length]: 1})

        assert.equal(percentileEdge(hist, CORES_EDGES, 0.95), CORES_EDGES.at(-1))
    })

    test('reports nothing when no minute was counted', () => {
        assert.equal(percentileEdge(histogramOf({}), CORES_EDGES, 0.95), null)
    })
})

describe('addHistograms', () => {
    test('adds counts slot by slot', () => {
        assert.deepEqual(addHistograms([1, 2], [3, 4]), [4, 6])
    })

    test('treats a missing histogram as absent', () => {
        assert.deepEqual(addHistograms(null, [1]), [1])
    })
})

const histogramOf = counts => {
    const hist = new Array(CORES_EDGES.length + 1).fill(0)
    Object.entries(counts).forEach(([slot, count]) => {
        hist[Number(slot)] = count
    })
    return hist
}
