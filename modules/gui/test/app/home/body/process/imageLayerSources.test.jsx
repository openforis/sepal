import {describe, expect, it} from 'vitest'

import {createImageLayerSourceResolver} from '~/app/home/body/process/imageLayerSources'
import {RecipeImageLayer} from '~/app/home/body/process/recipe/map/recipeImageLayer'
import {RecipeImageLayerSource} from '~/app/home/body/process/recipe/map/recipeImageLayerSource'
import {AssetImageLayer} from '~/app/home/map/imageLayerSource/assetImageLayer'
import {GoogleSatelliteImageLayer} from '~/app/home/map/imageLayerSource/googleSatelliteImageLayer'
import {PlanetImageLayer} from '~/app/home/map/imageLayerSource/planetImageLayer'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The presentation sources carry translated descriptions, and `msg` needs an intl instance no test mounts.
stubMessages(key => (Array.isArray(key) ? key.join('.') : key))

const recipeRendererFor = () => undefined
const resolveSource = createImageLayerSourceResolver(recipeRendererFor)

const ASSET = 'projects/p/assets/folder/my_asset'

const assetSource = sourceConfig =>
    resolveSource({source: {id: 's1', type: 'Asset', sourceConfig}})

describe('image layer source descriptors', () => {
    it('supplies the Recipe controls and drawing with their source and map', () => {
        const recipe = {id: 'host'}
        const source = {id: 'source', type: 'Recipe', sourceConfig: {recipeId: 'drawn', description: 'Drawn recipe'}}
        const map = {}
        const layerConfig = {visParams: null}
        const {description, sourceComponent, layerComponent} = resolveSource({recipe, source, map, layerConfig})

        expect(description).toBe('Drawn recipe')
        expect(sourceComponent.type).toBe(RecipeImageLayerSource)
        expect(sourceComponent.props).toEqual({source, map})
        expect(layerComponent.type).toBe(RecipeImageLayer)
        expect(layerComponent.props).toMatchObject({currentRecipe: recipe, source, map, layerConfig, recipeRendererFor})
    })

    it('supplies the Planet description and its layer options', () => {
        const source = {type: 'Planet', sourceConfig: {description: 'Planet basemap', planetApiKey: 'test-key'}}
        const map = {}
        const layerConfig = {}
        const {description, layerComponent} = resolveSource({source, map, layerConfig})

        expect(description).toBe('Planet basemap')
        expect(layerComponent.type).toBe(PlanetImageLayer)
        expect(layerComponent.props).toEqual({description, planetApiKey: 'test-key', map, layerConfig})
    })

    it('supplies the satellite description and layer', () => {
        const map = {}
        const {description, layerComponent} = resolveSource({source: {type: 'GoogleSatellite'}, map})

        expect(description).toBe('Google high-res satellite imagery')
        expect(layerComponent.type).toBe(GoogleSatelliteImageLayer)
        expect(layerComponent.props).toEqual({map})
    })

    it('returns an empty descriptor when the source or the Recipe host is missing', () => {
        expect(resolveSource({})).toEqual({})
        expect(resolveSource({source: {type: 'Recipe'}})).toEqual({})
    })

    it('rejects unsupported source types', () => {
        expect(() => resolveSource({source: {type: 'toString'}})).toThrow('Unsupported image layer source type: toString')
    })
})

describe('Asset image layer source display label', () => {
    it('shows only the basename for a legacy source saved without a label, keeping the full asset id internally', () => {
        const {description, layerComponent} = assetSource({asset: ASSET, metadata: {}})
        expect(description).toBe('my_asset')
        expect(layerComponent.type).toBe(AssetImageLayer)
        // The renderer/API still receives the full EE asset id.
        expect(layerComponent.props.source.sourceConfig.asset).toBe(ASSET)
    })

    it('uses an explicit label for display while keeping the full asset id internally', () => {
        const {description, layerComponent} = assetSource({asset: ASSET, label: 'Friendly name', metadata: {}})
        expect(description).toBe('Friendly name')
        expect(layerComponent.props.source.sourceConfig.asset).toBe(ASSET)
    })
})

// Palette, Legend and Values are derived from the stored visualization's type.
describe.each(['Recipe', 'Asset'])('%s presentation feature layer sources', type => {
    const presentationTypes = visParams => {
        const {getFeatureLayerSources} = resolveSource({
            recipe: {id: 'recipe-1', type: 'SYNTHETIC'},
            source: {id: 's1', type, sourceConfig: {recipeId: 'recipe-1', asset: ASSET, metadata: {}}},
            layerConfig: {visParams}
        })
        return getFeatureLayerSources().map(({type}) => type)
    }

    it('offers a Palette for a continuous visualization', () => {
        expect(presentationTypes({type: 'continuous', bands: ['ndvi']})).toEqual(['Palette'])
    })

    it('offers a Legend for a categorical visualization', () => {
        expect(presentationTypes({type: 'categorical', bands: ['class']})).toEqual(['Legend'])
    })

    it('offers Values for an rgb visualization', () => {
        expect(presentationTypes({type: 'rgb', bands: ['red', 'green', 'blue']})).toEqual(['Values'])
    })

    it('offers Values for an hsv visualization', () => {
        expect(presentationTypes({type: 'hsv', bands: ['h', 's', 'v']})).toEqual(['Values'])
    })

    it('offers no presentation once the visualization has been cleared', () => {
        expect(presentationTypes(null)).toEqual([])
    })
})
