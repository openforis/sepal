import _ from 'lodash'

import {AssetImageLayer} from '~/app/home/map/imageLayerSource/assetImageLayer'
import {GoogleSatelliteImageLayer} from '~/app/home/map/imageLayerSource/googleSatelliteImageLayer'
import {PlanetImageLayer} from '~/app/home/map/imageLayerSource/planetImageLayer'
import {createLegendFeatureLayerSource} from '~/app/home/map/legendFeatureLayerSource'
import {createPaletteFeatureLayerSource} from '~/app/home/map/paletteFeatureLayerSource'
import {createValuesFeatureLayerSource} from '~/app/home/map/valuesFeatureLayerSource'

import {assetDisplayLabel} from './mapLayout/assetLabel'
import {RecipeImageLayer} from './recipe/map/recipeImageLayer'
import {RecipeImageLayerSource} from './recipe/map/recipeImageLayerSource'

const ASSET_RECIPE_FEATURE_LAYER_SOURCES = {
    continuous: () => [createPaletteFeatureLayerSource()],
    categorical: () => [createLegendFeatureLayerSource()],
    rgb: () => [createValuesFeatureLayerSource()],
    hsv: () => [createValuesFeatureLayerSource()]
}

const getAssetRecipeFeatureLayerSources = layerConfig => {
    const visParams = layerConfig && layerConfig.visParams
    if (_.isObject(visParams)) {
        const assetRecipeFeatureLayerSource = ASSET_RECIPE_FEATURE_LAYER_SOURCES[visParams.type]
        return assetRecipeFeatureLayerSource ? assetRecipeFeatureLayerSource() : []
    }
    return []
}

export const createImageLayerSourceResolver = recipeRendererFor => args => {
    const {source} = args
    if (!source) return {}
    const {type} = source
    if (!Object.hasOwn(sourceTypes, type)) {
        throw Error(`Unsupported image layer source type: ${type}`)
    }
    return sourceTypes[type](args, recipeRendererFor)
}

const sourceTypes = {
    Recipe: ({recipe, source, layerConfig = {}, map, boundsChanged$, dragging$, cursor$}, recipeRendererFor) =>
        recipe ? {
            description: source.sourceConfig.description,
            sourceComponent: (
                <RecipeImageLayerSource
                    key={source.id}
                    source={source}
                    map={map}/>
            ),
            layerComponent: (
                <RecipeImageLayer
                    recipeRendererFor={recipeRendererFor}
                    currentRecipe={recipe}
                    source={source}
                    layerConfig={layerConfig}
                    map={map}
                    boundsChanged$={boundsChanged$}
                    dragging$={dragging$}
                    cursor$={cursor$}
                />
            ),
            getFeatureLayerSources: () => getAssetRecipeFeatureLayerSources(layerConfig)
        } : {},

    Asset: ({source, layerConfig, map, boundsChanged$, dragging$, cursor$}) => ({
        // Show the user-facing asset name; legacy sources without a label fall back to the basename via
        // metadata/asset, never the full EE asset id.
        description: assetDisplayLabel({
            label: source.sourceConfig.label,
            asset: source.sourceConfig.asset,
            metadata: source.sourceConfig.metadata
        }),
        layerComponent: (
            <AssetImageLayer
                source={source}
                layerConfig={layerConfig}
                map={map}
                boundsChanged$={boundsChanged$}
                dragging$={dragging$}
                cursor$={cursor$}
            />
        ),
        getFeatureLayerSources: () => getAssetRecipeFeatureLayerSources(layerConfig)
    }),

    Planet: ({source: {sourceConfig}, layerConfig, map}) => ({
        description: sourceConfig.description,
        layerComponent: (
            <PlanetImageLayer
                layerConfig={layerConfig}
                planetApiKey={sourceConfig.planetApiKey}
                description={sourceConfig.description}
                map={map}/>
        )
    }),

    GoogleSatellite: ({map}) => ({
        description: 'Google high-res satellite imagery',
        layerComponent: (
            <GoogleSatelliteImageLayer map={map}/>
        )
    })
}
