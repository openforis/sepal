// adviceMetrics — what the usage advice is finding, for calibrating it before users see it.
//
// createCounter and createGauge on the main thread land in prom-client's default global registry,
// which the shared httpServer already serves at GET /metrics.

import {createCounter, createGauge} from '#sepal/metrics'

export const createAdviceMetrics = ({counterFactory = createCounter, gaugeFactory = createGauge} = {}) => {
    const advisedCounter = counterFactory({
        name: 'sepal_instance_advice_total',
        help: 'Sessions advised a cheaper instance type (in log mode: sessions that would have been)',
        labelNames: ['pattern', 'mode', 'instance_type'],
    })
    const wasteRateGauge = gaugeFactory({
        name: 'sepal_instance_waste_rate_usd',
        help: 'USD per hour the running sessions of each instance type cost above the type that fits them',
        labelNames: ['instance_type'],
    })

    const advised = ({pattern, mode, instanceType}) =>
        advisedCounter.inc({pattern, mode, instance_type: instanceType})

    // Reset first, so a type with no wasting session left drops out instead of keeping its last value.
    const setWasteRates = rates => {
        wasteRateGauge.reset()
        rates.forEach((rate, instanceType) => wasteRateGauge.set({instance_type: instanceType}, rate))
    }

    return {advised, setWasteRates}
}
