import {describe, expect, it} from 'vitest'

import {selectFeatureLayers} from '~/app/home/map/featureLayerSelection'

describe('selectFeatureLayers with an image layer on the map', () => {
    it('selects presentation layers alongside the independent ones', () => {
        expect(typesOf({imageLayer: IMAGE_LAYER, sourceIds: ['aoi', 'labels', 'palette', 'legend', 'values']}))
            .toEqual(['Aoi', 'Labels', 'Palette', 'Legend', 'Values'])
    })
})

describe('selectFeatureLayers with no image layer on the map', () => {
    it.each(['palette', 'legend', 'values'])('withholds %s', sourceId => {
        expect(typesOf({imageLayer: null, sourceIds: [sourceId]})).toEqual([])
    })

    it('keeps the layers that do not describe an image', () => {
        expect(typesOf({imageLayer: null, sourceIds: ['aoi', 'labels', 'table', 'palette']}))
            .toEqual(['Aoi', 'Labels', 'EETableAsset'])
    })

    it('returns withheld layers with their saved preferences once the image layer is back', () => {
        const featureLayers = [
            {sourceId: 'palette', disabled: false, layerConfig: {a: 1}},
            {sourceId: 'legend', disabled: true},
            {sourceId: 'values'}
        ]
        const before = structuredClone(featureLayers)

        const withheld = selectFeatureLayers({featureLayers, featureLayerSources: SOURCES, imageLayer: null})
        const restored = selectFeatureLayers({featureLayers, featureLayerSources: SOURCES, imageLayer: IMAGE_LAYER})

        expect(withheld).toEqual([])
        expect(restored.map(({sourceId, layerConfig, layerIndex}) => ({sourceId, layerConfig, layerIndex})))
            .toEqual([
                {sourceId: 'palette', layerConfig: {a: 1}, layerIndex: 1},
                {sourceId: 'values', layerConfig: undefined, layerIndex: 2}
            ])
        expect(featureLayers).toEqual(before)
    })
})

describe('selectFeatureLayers draw indices', () => {
    it('numbers the enabled entries from one, in order', () => {
        expect(indicesOf({imageLayer: IMAGE_LAYER, featureLayers: [
            {sourceId: 'aoi'}, {sourceId: 'labels'}, {sourceId: 'table'}
        ]})).toEqual([['aoi', 1], ['labels', 2], ['table', 3]])
    })

    it('excludes disabled entries from the numbering', () => {
        expect(indicesOf({imageLayer: IMAGE_LAYER, featureLayers: [
            {sourceId: 'aoi', disabled: true}, {sourceId: 'labels'}, {sourceId: 'table', disabled: false}
        ]})).toEqual([['labels', 1], ['table', 2]])
    })

    it('keeps the slot of an entry whose source is unresolved', () => {
        expect(indicesOf({imageLayer: IMAGE_LAYER, featureLayers: [
            {sourceId: 'aoi'}, {sourceId: 'gone'}, {sourceId: 'table'}
        ]})).toEqual([['aoi', 1], ['table', 3]])
    })

    it('keeps the slot of a withheld presentation entry', () => {
        expect(indicesOf({imageLayer: null, featureLayers: [
            {sourceId: 'aoi'}, {sourceId: 'palette'}, {sourceId: 'table'}
        ]})).toEqual([['aoi', 1], ['table', 3]])
    })

    it('does not number a disabled entry that is also unresolved', () => {
        expect(indicesOf({imageLayer: IMAGE_LAYER, featureLayers: [
            {sourceId: 'gone', disabled: true}, {sourceId: 'aoi'}
        ]})).toEqual([['aoi', 1]])
    })
})

const SOURCES = [
    {id: 'aoi', type: 'Aoi'},
    {id: 'labels', type: 'Labels'},
    {id: 'table', type: 'EETableAsset'},
    {id: 'palette', type: 'Palette'},
    {id: 'legend', type: 'Legend'},
    {id: 'values', type: 'Values'}
]

const IMAGE_LAYER = {addToMap$: () => {}}

const typesOf = ({imageLayer, sourceIds}) =>
    selectFeatureLayers({
        featureLayers: sourceIds.map(sourceId => ({sourceId})),
        featureLayerSources: SOURCES,
        imageLayer
    }).map(({source: {type}}) => type)

const indicesOf = ({imageLayer, featureLayers}) =>
    selectFeatureLayers({featureLayers, featureLayerSources: SOURCES, imageLayer})
        .map(({sourceId, layerIndex}) => [sourceId, layerIndex])
