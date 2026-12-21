import {describe, expect, it} from 'vitest'

import * as bandMath from '~/app/home/body/process/recipe/bandMath/visualizations'
import * as stack from '~/app/home/body/process/recipe/stack/visualizations'

// Band Math and Stack offer their inputs' styles as presets, re-expressed in their output's band names and grouped by
// input. A selector resolves a layer's saved selection against these options: by the identity a preset carries, by its
// bands when it has none. The options are what that resolution reads, so they are stated here, over the real builders.

const RADAR = {id: 'v-radar', bands: ['VV', 'VH', 'VV'], type: 'rgb'}
const RATIO = {id: 'v-ratio', bands: ['VV', 'VH', 'VV'], type: 'rgb', gamma: 2}
const UNIDENTIFIED = {bands: ['VH'], type: 'continuous'}
const OVER_MISSING_BAND = {id: 'v-gone', bands: ['VV', 'ratio'], type: 'rgb'}

// Each type's own model over one asset with VV and VH, its bands output under their own names unless renamed.
const RECIPES = {
    'Band Math': {
        builder: bandMath,
        recipeOf: (visualizations, {renamed = {}, images} = {}) => ({
            model: {
                inputImagery: {images: images || [{imageId: 'i-1', type: 'ASSET', id: 'users/x/radar', visualizations}]},
                outputBands: {outputImages: [{imageId: 'i-1', outputBands: ['VV', 'VH'].map(name =>
                    ({name, defaultOutputName: name, outputName: renamed[name]}))}]}
            }
        })
    },
    Stack: {
        builder: stack,
        recipeOf: (visualizations, {renamed = {}, images} = {}) => ({
            model: {
                inputImagery: {images: images || [{imageId: 'i-1', type: 'ASSET', id: 'users/x/radar', visualizations}]},
                bandNames: {bandNames: [{imageId: 'i-1', bands: ['VV', 'VH'].map(name =>
                    ({originalName: name, outputName: renamed[name] || name}))}]}
            }
        })
    }
}

describe.each(Object.keys(RECIPES))('the preset options of a %s layer', type => {
    const {builder, recipeOf} = RECIPES[type]

    it('are the styles of an input labelled by what the preset shows, under the input\'s own name', () => {
        const options = builder.visualizationOptions(recipeOf([RADAR]), {})

        expect(options).toEqual([{
            label: 'users/x/radar',
            options: [{value: RADAR.id, label: 'VV, VH, VV', visParams: RADAR}]
        }])
    })

    it('group the styles of an input recipe under that recipe\'s name', () => {
        const recipe = recipeOf([], {images: [{imageId: 'i-1', type: 'RECIPE_REF', id: 'r-1', visualizations: [RADAR]}]})

        const options = builder.visualizationOptions(recipe, {'r-1': 'Radar mosaic'})

        expect(options.map(({label}) => label)).toEqual(['Radar mosaic'])
    })

    it('identify a preset without an identity by its bands', () => {
        const [{options: [option]}] = builder.visualizationOptions(recipeOf([UNIDENTIFIED]), {})

        expect(option.value).toBe('VH')
    })

    it('keep two presets over the same bands apart by their identities', () => {
        const [{options}] = builder.visualizationOptions(recipeOf([RADAR, RATIO]), {})

        expect(options.map(({value}) => value)).toEqual([RADAR.id, RATIO.id])
        expect(options[1].visParams).toMatchObject({id: RATIO.id, gamma: 2})
    })

    it('express a style in the names its bands are output under', () => {
        const [{options: [option]}] = builder.visualizationOptions(recipeOf([RADAR], {renamed: {VV: 'vertical'}}), {})

        expect(option.visParams.bands).toEqual(['vertical', 'VH', 'vertical'])
        expect(option.label).toBe('vertical, VH, vertical')
    })

    it('leave out a style over a band the output does not have', () => {
        const [{options}] = builder.visualizationOptions(recipeOf([OVER_MISSING_BAND, UNIDENTIFIED]), {})

        expect(options.map(({visParams}) => visParams.bands)).toEqual([['VH']])
    })
})
