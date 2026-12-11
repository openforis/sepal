import assert from 'node:assert/strict'
import {describe, it} from 'node:test'

// The types a Band Math guarantees the bands it exports: those its calculations cast them to, declared so that a file
// export marks its missing pixels without building the image first (geoTiff.js).

const {default: bandMath} = await import('#sepal/ee/bandMath/bandMath')

const UINT8 = {precision: 'int', min: 0, max: 255}
const INT16 = {precision: 'int', min: -32768, max: 32767}

describe('the band types a Band Math declares', () => {
    it('are the data types its calculations cast their output bands to', () => {
        const recipe = bandMathOf([calculation('c1', 'uint8'), calculation('c2', 'short')], [output('c1', 'class'), output('c2', 'delta')])

        assert.deepEqual(recipe.getBandTypes(), [UINT8, INT16])
    })

    it('are not declared where an output band is of an input image', () => {
        const recipe = bandMathOf([calculation('c1', 'uint8')], [output('c1', 'class'), output('i1', 'red')])

        assert.equal(recipe.getBandTypes(), undefined)
    })

    it('are not declared where a calculation leaves its type to Earth Engine', () => {
        const recipe = bandMathOf([calculation('c1', 'auto')], [output('c1', 'ratio')])

        assert.equal(recipe.getBandTypes(), undefined)
    })

    it('are those of the bands selected', () => {
        const recipe = bandMathOf([calculation('c1', 'uint8'), calculation('c2', 'auto')], [output('c1', 'class'), output('c2', 'ratio')], ['class'])

        assert.deepEqual(recipe.getBandTypes(), [UINT8])
    })
})

const bandMathOf = (calculations, outputImages, selection = []) => bandMath({
    model: {
        inputImagery: {images: [{imageId: 'i1', name: 'image', type: 'ASSET', id: 'users/x/image', includedBands: [{name: 'red'}]}]},
        calculations: {calculations},
        outputBands: {outputImages}
    }
}, {selection})

const calculation = (imageId, dataType) =>
    ({imageId, name: imageId, type: 'EXPRESSION', expression: 'image.red', dataType, includedBands: [{name: imageId}]})

const output = (imageId, name) =>
    ({imageId, outputBands: [{name: imageId === 'i1' ? 'red' : imageId, defaultOutputName: name}]})
