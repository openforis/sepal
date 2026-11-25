import {configDefaults, defineConfig, mergeConfig} from 'vitest/config'

import base from './vite.config.js'

// `npm test`: the files listed here run in long-lived workers that keep the modules they import from file to file; every
// other test file runs isolated, in a worker of its own. A file is listed once it passes beside the others in any order:
// it mocks no shared module differently from them, and leaves nothing registered, installed or pending.
// `npm test -- --config vite.config.js` runs every file isolated, which tells whether a failure comes from sharing.
const REUSED = [
    'src/app/home/body/process/imageSource.test.js',
    'src/app/home/body/process/mapLayout/dependencyLayerSources.test.js',
    'src/app/home/body/process/recipe/bandMath/bandMathOutput.test.js',
    'src/app/home/body/process/recipe/bandMath/chainRequirements.test.js',
    'src/app/home/body/process/recipe/baytsHistorical/baytsHistoricalOutput.test.js',
    'src/app/home/body/process/recipe/collections/collectionClassifierRequirements.test.js',
    'src/app/home/body/process/recipe/masking/maskingImageLayer.test.js',
    'src/app/home/body/process/recipe/outputs/mapDependencyGraph.test.js',
    'src/app/home/body/process/recipe/outputs/modelDerivedOutput.test.js',
    'src/app/home/body/process/recipe/outputs/registeredPresentation.test.js',
    'src/app/home/body/process/recipe/outputs/visualizationMatching.test.js',
    'src/app/home/body/process/recipe/planetMosaic/planetMosaicOutput.test.js',
    'src/app/home/body/process/recipe/pyeoAlerts/sourcesRequirements.test.js',
    'src/app/home/body/process/recipe/requirements/operationAvailability.test.js',
    'src/app/home/body/process/recipe/requirements/selectedSourceStatus.test.js',
    'src/app/home/body/process/recipe/requirements/sourceRequirements.test.js',
    'src/app/home/body/process/recipe/retrieve/assetDestinationAncestor.test.js',
    'src/app/home/body/process/recipe/retrieve/retrieveOutput.test.js',
    'src/app/home/body/process/recipe/sources/segmentEvidence.test.js',
    'src/app/home/body/process/recipe/sources/sourceEvidence.test.js',
    'src/app/home/body/process/recipe/stack/stackOutput.test.js',
    'src/app/home/body/process/recipeTypeRegistry.test.js',
    'src/app/home/body/process/sourceRuntime/assetRefresh.test.js',
    'src/app/home/body/process/sourceRuntime/calculationEvidence.test.js',
    'src/app/home/body/process/sourceRuntime/credentialReplacement.test.js',
    'src/app/home/body/process/sourceRuntime/listingRefresh.test.js',
    'src/app/home/body/process/sourceRuntime/observationRegistry.test.js',
    'src/app/home/body/process/sourceRuntime/outputRegistry.test.js',
    'src/widget/buttonPopup.test.jsx',
    'src/widget/label.test.jsx',
    'src/widget/relativeTime.test.jsx'
]

export default mergeConfig(base, defineConfig({
    test: {
        projects: [
            {extends: true, test: {name: 'reused', include: REUSED, isolate: false}},
            {extends: true, test: {name: 'isolated', exclude: [...configDefaults.exclude, ...REUSED]}}
        ]
    }
}))
