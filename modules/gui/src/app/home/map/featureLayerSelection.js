import {isPresentationFeatureLayer} from './featureLayerOrder'

// Palette, Legend and Values annotate the image layer on the map - they read its visParams straight out of the
// store - so with no image layer they would annotate one that is not there. They are withheld here, from what is
// drawn: the persisted entry and the user's enabled preference are untouched, and both come back with the layer.
// Every other feature layer stands on its own and is unaffected.
//
// layerIndex is the entry's position among the enabled entries, so unresolved and withheld entries keep their
// slot and the remaining layers do not shift.
export const selectFeatureLayers = ({featureLayers, featureLayerSources, imageLayer}) =>
    featureLayers
        .filter(({disabled}) => disabled !== true)
        .flatMap((layer, i) => {
            const source = featureLayerSources.find(({id}) => id === layer.sourceId)
            return source && !describesMissingImage(source, imageLayer)
                ? [{sourceId: layer.sourceId, source, layerConfig: layer.layerConfig, layerIndex: i + 1}]
                : []
        })

const describesMissingImage = ({type}, imageLayer) =>
    !imageLayer && isPresentationFeatureLayer(type)
