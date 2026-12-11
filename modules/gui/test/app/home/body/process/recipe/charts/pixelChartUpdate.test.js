import {describe, expect, it} from 'vitest'

import {pixelChartUpdate} from '~/app/home/body/process/recipe/charts/pixelChartUpdate'

describe('what an open pixel chart does on an update', () => {
    describe('when it cannot read', () => {
        it('reads nothing and lets go of what it shows while no pixel is charted', () => {
            const update = pixelChartUpdate(chartOf({latLng: null}), chartOf(), BANDS)

            expect(update).toEqual({clear: true})
        })

        it('closes where its operations are withdrawn, even though the band selected is no longer offered', () => {
            const update = pixelChartUpdate(chartOf({gate: WITHDRAWN, band: 'gone'}), chartOf(), BANDS)

            expect(update).toEqual({close: true})
        })

        it('reads nothing and does not close where no pixel is charted, whatever the gate', () => {
            const update = pixelChartUpdate(chartOf({latLng: null, gate: WITHDRAWN}), chartOf(), BANDS)

            expect(update).toEqual({clear: true})
        })
    })

    describe('selecting a band before loading', () => {
        it('replaces a band no longer offered, reading nothing until the replacement is in the form', () => {
            const update = pixelChartUpdate(chartOf({band: 'gone'}), chartOf({band: 'gone'}), BANDS)

            expect(update).toEqual({clear: true, select: 'ndvi'})
        })

        it('selects the first band offered where none is selected yet, reading nothing yet', () => {
            const update = pixelChartUpdate(chartOf({band: null}), undefined, BANDS)

            expect(update).toEqual({clear: true, select: 'ndvi'})
        })

        it('selects nothing and reads nothing where no band is offered', () => {
            const update = pixelChartUpdate(chartOf({band: 'ndvi'}), chartOf({band: 'ndvi'}), [])

            expect(update).toEqual({clear: true, select: null})
        })

        it('keeps a band that is offered, though it is not the first', () => {
            const update = pixelChartUpdate(chartOf({band: 'regression'}), undefined, BANDS)

            expect(update).toEqual({clear: true, load: 'regression'})
        })
    })

    describe('when it first appears', () => {
        it('reads the band selected', () => {
            const update = pixelChartUpdate(chartOf(), undefined, BANDS)

            expect(update).toEqual({clear: true, load: 'ndvi'})
        })

        it('reads nothing while its operations are gated, waiting', () => {
            const update = pixelChartUpdate(chartOf({gate: WAITING}), undefined, BANDS)

            expect(update).toEqual({clear: true})
        })
    })

    describe('as what it is computed from, its pixel or its band changes', () => {
        it.each([
            ['what it is computed from', {computation: ['other']}, {clear: true, load: 'ndvi'}],
            ['its pixel', {latLng: {lat: 3, lng: 4}}, {clear: true, load: 'ndvi'}],
            ['its band', {band: 'regression'}, {clear: true, load: 'regression'}]
        ])('reads again where %s changes', (_what, change, expected) => {
            expect(pixelChartUpdate(chartOf(change), chartOf(), BANDS)).toEqual(expected)
        })

        it('lets go of the earlier read without asking while its operations are gated', () => {
            const update = pixelChartUpdate(chartOf({computation: ['other'], gate: WAITING}), chartOf(), BANDS)

            expect(update).toEqual({clear: true})
        })

        it('keeps what it has where nothing it depends on changes, a copy of the same computation being as good', () => {
            const update = pixelChartUpdate(chartOf({computation: [{...RECORD}]}), chartOf(), BANDS)

            expect(update).toEqual({})
        })
    })

    describe('as its operations are held and released at an unchanged computation', () => {
        it('lets go of what it reads where a hold appears, as while a save of what it depends on is pending', () => {
            const update = pixelChartUpdate(chartOf({gate: WAITING}), chartOf(), BANDS)

            expect(update).toEqual({clear: true})
        })

        it('keeps waiting without further action while the hold lasts', () => {
            const update = pixelChartUpdate(chartOf({gate: WAITING}), chartOf({gate: WAITING}), BANDS)

            expect(update).toEqual({})
        })

        it('reads again once the hold is lifted', () => {
            const update = pixelChartUpdate(chartOf(), chartOf({gate: WAITING}), BANDS)

            expect(update).toEqual({clear: true, load: 'ndvi'})
        })
    })
})

const BANDS = ['ndvi', 'regression']
const RECORD = {id: 'recipe-1', model: {}}
const WAITING = {wait: true, withdraw: false, code: 'SOURCE_PENDING'}
const WITHDRAWN = {wait: false, withdraw: true, code: 'CONFIGURATION_UNMET'}

const chartOf = ({latLng = {lat: 1, lng: 2}, gate = null, computation = [RECORD], band = 'ndvi'} = {}) => ({
    latLng,
    operationsGate: gate,
    computation,
    inputs: {selectedBand: {value: band}}
})
