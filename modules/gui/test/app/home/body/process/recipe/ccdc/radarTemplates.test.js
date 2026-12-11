import {describe, expect, it} from 'vitest'

import {stubMessages} from '~test/stubMessages.test.fixtures'

stubMessages(key => (Array.isArray(key) ? key.join('.') : key))

const {getAllVisualizations} = await import('~/app/home/body/process/recipe/ccdc/ccdcRecipe')
const {toHarmonicVisualization} = await import('~/app/home/body/process/recipe/ccdc/harmonicVisualizations')

// The templates a CCDC over Sentinel-1 offers for its measures: a point-in-time radar composite's presets at the
// collection's scale, then each measure's harmonics. Collection templates, whatever Radar Mosaic declares.
describe('the templates a radar CCDC offers', () => {
    it('are the point-in-time radar presets scaled a hundredfold, then the harmonics of each polarisation and their ratio', () => {
        const ccdc = {type: 'CCDC', model: {sources: {dataSets: {SENTINEL_1: ['SENTINEL_1']}}, options: {}}}

        expect(getAllVisualizations(ccdc).map(essentials)).toEqual([
            {type: 'rgb', bands: ['VV', 'VH', 'ratio_VV_VH'], min: [-2000, -2500, 300], max: [0, -500, 1400], baseBands: ['VV', 'VH', 'ratio_VV_VH']},
            {type: 'continuous', bands: ['dayOfYear'], min: [0], max: [36600], palette: ['#00FFFF', '#000099'], baseBands: ['dayOfYear']},
            {type: 'continuous', bands: ['daysFromTarget'], min: [0], max: [18300], palette: ['#00FF00', '#FF0000'], baseBands: ['daysFromTarget']},
            ...['VV', 'VH', 'ratio_VV_VH'].map(band => essentials(toHarmonicVisualization(band)))
        ])
    })

    it('uses the ALOS-2 bands and scales its ratio separately from backscatter', () => {
        const ccdc = {type: 'CCDC', model: {sources: {dataSets: {ALOS_2: ['ALOS_2']}}, options: {}}}

        const styles = getAllVisualizations(ccdc)

        expect(styles[0]).toMatchObject({
            bands: ['HH', 'HV', 'ratio_HH_HV'], min: [-2000, -2500, 3000], max: [0, -500, 14000]
        })
        expect(styles.filter(({type}) => type === 'hsv').map(({bands}) => bands[0])).toEqual([
            'HH_phase_1', 'HV_phase_1', 'ratio_HH_HV_phase_1'
        ])
    })
})

const essentials = ({type, bands, min, max, palette, baseBands}) =>
    ({type, bands, min, max, ...(palette && {palette}), ...(baseBands && {baseBands})})
