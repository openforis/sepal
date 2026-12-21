import assert from 'node:assert/strict'
import {describe, test} from 'node:test'

import {createAdviceMetrics} from './adviceMetrics.js'

describe('adviceMetrics', () => {
    test('a type that stops wasting leaves the waste-rate gauge', () => {
        const {gauge, metrics} = withFakes()

        metrics.setWasteRates(new Map([['M6a4xlarge', 0.75], ['G52xlarge', 1.33]]))
        metrics.setWasteRates(new Map([['G52xlarge', 1.2]]))

        assert.deepEqual(gauge.values, {G52xlarge: 1.2})
    })

    test('counts advice by pattern, mode and instance type', () => {
        const {counter, metrics} = withFakes()

        metrics.advised({pattern: 'idle', mode: 'log', instanceType: 'M6a4xlarge'})

        assert.deepEqual(counter.increments, [{pattern: 'idle', mode: 'log', instance_type: 'M6a4xlarge'}])
    })
})

const withFakes = () => {
    const gauge = {
        values: {},
        reset() {
            this.values = {}
        },
        set(labels, value) {
            this.values[labels.instance_type] = value
        },
    }
    const counter = {
        increments: [],
        inc(labels) {
            this.increments.push(labels)
        },
    }
    const metrics = createAdviceMetrics({gaugeFactory: () => gauge, counterFactory: () => counter})
    return {gauge, counter, metrics}
}
