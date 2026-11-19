import {get$, post$, postJson$} from '~/http-client'

export default {
    healthcheck$: () =>
        get$('/api/gee/healthcheck', {
            retry: {
                maxRetries: 0
            }
        }),

    preview$: ({recipe, ...params}) =>
        postJson$('/api/gee/preview', {
            body: {recipe, ...params},
            retry: {
                maxRetries: 0
            }
        }),

    bands$: ({asset, recipe, ...params}) =>
        postJson$('/api/gee/bands', {
            body: {asset, recipe, ...params},
            retry: {
                maxRetries: 0
            }
        }),

    histogram$: ({recipe, band, aoi, mapBounds, ...params}) =>
        postJson$('/api/gee/image/histogram', {
            body: {recipe, band, aoi, mapBounds, ...params},
            retry: {
                maxRetries: 0
            }
        }),

    createFolder$: ({id}) =>
        postJson$('/api/gee/asset/createFolder', {
            body: {id},
            retry: {
                maxRetries: 0
            }
        }),

    assetMetadata$: ({asset, allowedTypes, includeNominalScale}) =>
        postJson$('/api/gee/assetMetadata', {
            body: {asset, allowedTypes, includeNominalScale},
            retry: {
                maxRetries: 0
            }
        }),

    // Each asset's change token, read from its metadata alone (modules/gee/src/jobs/ee/asset/versions.js).
    assetVersions$: ({ids}) =>
        postJson$('/api/gee/assetVersions', {
            body: {ids},
            retry: {
                maxRetries: 0
            }
        }),

    imageMetadata$: ({asset, recipe}) =>
        postJson$('/api/gee/imageMetadata', {
            body: {asset, recipe},
            retry: {
                maxRetries: 0
            }
        }),

    distinctBandValues$: ({recipe, band, aoi, mapBounds, ...params}) =>
        postJson$('/api/gee/image/distinctBandValues', {
            body: {recipe, band, aoi, mapBounds, ...params},
            retry: {
                maxRetries: 0
            }
        }),

    sampleImage$: ({recipeToSample, count, scale, classBand, recipe, bands}) =>
        postJson$('/api/gee/image/sample', {
            body: {recipeToSample, count, scale, classBand, recipe, bands},
            retry: {
                maxRetries: 0
            }
        }),

    sceneAreas$: ({aoi, source}) =>
        postJson$('/api/gee/sceneareas', {
            body: {aoi, source},
            retry: {
                maxRetries: 0
            }
        }),

    recipeGeometry$: ({recipe, color, fillColor, width}) =>
        postJson$('/api/gee/recipe/geometry', {
            body: {recipe, color, fillColor, width},
            retry: {
                maxRetries: 0
            }
        }),

    recipeBounds$: recipe =>
        postJson$('/api/gee/recipe/bounds', {
            body: {recipe},
            retry: {
                maxRetries: 0
            }
        }),

    aoiBounds$: aoi =>
        postJson$('/api/gee/aoi/bounds', {
            body: {aoi},
            retry: {
                maxRetries: 0
            }
        }),

    aoiGeoId$: ({id, bufferMeters}) =>
        postJson$('/api/gee/aoi/geoId', {
            body: {id, bufferMeters},
            retry: {
                maxRetries: 0
            }
        }),

    aoiGeometry$: ({aoi, color, fillColor, width}) =>
        postJson$('/api/gee/aoi/geometry', {
            body: {aoi, color, fillColor, width},
            retry: {
                maxRetries: 0
            }
        }),

    loadEETableColumns$: tableId =>
        get$('/api/gee/table/columns', {
            query: {tableId},
            retry: {
                maxRetries: 0
            }
        }),

    loadEETableColumnValues$: (tableId, columnName) =>
        get$('/api/gee/table/columnValues', {
            query: {tableId, columnName},
            retry: {
                maxRetries: 0
            }
        }),

    loadEETableRows$: (tableId, columns) =>
        get$('/api/gee/table/rows', {
            query: {tableId, columns},
            retry: {
                maxRetries: 0
            }
        }),

    eeTableMap$: ({tableId, columnName, columnValue, buffer, color, fillColor, pointSize, width, style, featureFilter}) =>
        get$('/api/gee/table/map', {
            query: {
                tableId,
                columnName,
                columnValue,
                buffer,
                color,
                fillColor,
                pointSize,
                width,
                style: style ? JSON.stringify(style) : undefined,
                featureFilter: featureFilter ? JSON.stringify(featureFilter) : undefined
            },
            retry: {
                maxRetries: 0
            }
        }),

    queryEETable$: ({select, from, where, distinct, orderBy}) =>
        postJson$('/api/gee/table/query', {
            body: {select, from, where, distinct, orderBy},
            retry: {
                maxRetries: 0
            }
        }),

    loadTimeSeriesObservations$: ({recipe, latLng, bands}) =>
        postJson$('/api/gee/timeSeries/loadObservations', {
            body: {recipe, latLng, bands},
            retry: {
                maxRetries: 0
            }
        }),

    loadCCDCSegments$: ({recipe, latLng, bands}) =>
        postJson$('/api/gee/ccdc/loadSegments', {
            body: {recipe, latLng, bands},
            retry: {
                maxRetries: 0
            }
        }),

    loadDiasObservations$: ({recipe, latLng}) =>
        postJson$('/api/gee/dias/loadObservations', {
            body: {recipe, latLng},
            retry: {
                maxRetries: 0
            }
        }),

    loadLandTrendrSegments$: ({recipe, latLng}) =>
        postJson$('/api/gee/landTrendr/loadSegments', {
            body: {recipe, latLng},
            retry: {
                maxRetries: 0
            }
        }),

    gediCalibration$: dataSet =>
        postJson$('/api/gee/regression/gediCalibration', {
            body: {dataSet},
            retry: {
                maxRetries: 0
            }
        }),

    gediFootprints$: (dataSet, image) =>
        postJson$('/api/gee/regression/gediFootprints', {
            body: {dataSet, image},
            retry: {
                maxRetries: 0
            }
        }),

    nextReferenceDataPoints$: recipe =>
        postJson$('/api/gee/nextReferenceDataPoints', {
            body: recipe,
            retry: {
                maxRetries: 0
            }
        }),

    datasets$: (text, allowedTypes) =>
        get$('/api/gee/datasets', {
            query: {text, allowedTypes},
            retry: {
                maxRetries: 0
            }
        }),

    listCompletedTasks$: () =>
        get$('/api/gee/task/listCompleted', {
            retry: {
                maxRetries: 0
            }
        }),

    projects$: () =>
        get$('/api/gee/projects', {
            retry: {
                maxRetries: 0
            }
        }),

    scenesInSceneArea$: ({sceneAreaId, dates, sources, sceneSelectionOptions}) =>
        get$(`/api/scene/sceneareas/${sceneAreaId}`, {
            query: {
                query: JSON.stringify({dates, sources, sceneSelectionOptions})
            }
        }),

    autoSelectScenes$: ({sceneAreaIds, sources, dates, sceneSelectionOptions, sceneCount, cloudCoverTarget}) =>
        post$('/api/scene/best-scenes', {
            body: {
                query: JSON.stringify({
                    sceneAreaIds, sources, dates, sceneSelectionOptions, sceneCount, cloudCoverTarget
                })
            }
        }),

    // With `evidence`, answered {groups, calculatedFrom}: what the areas were calculated from.
    areaPerStratum$: ({aoi, stratification, band, scale, crs, batch, evidence}) =>
        postJson$('/api/gee/samplingDesign/areaPerStratum', {
            body: {aoi, stratification, band, scale, crs, batch, evidence},
            // No HTTP retry: Online should surface EE failures promptly, and Batch task submission should
            // not be repeated by the client.
            retry: {
                maxRetries: 0
            }
        }),

    // With `evidence`, answered {probabilityPerStratum, calculatedFrom, stratumFrameEvidence}: what they were calculated
    // from, and the frame alone again for clients of the previous release.
    probabilityPerStratum$: ({aoi, stratification, stratificationBand, probability, probabilityBand, mode, targetClass, scale, crs, batch, evidence}) =>
        postJson$('/api/gee/samplingDesign/probabilityPerStratum', {
            body: {aoi, stratification, stratificationBand, probability, probabilityBand, mode, targetClass, scale, crs, batch, evidence},
            // No HTTP retry: Online should surface EE failures promptly, and Batch task submission should
            // not be repeated by the client.
            retry: {
                maxRetries: 0
            }
        }),

    // What a declared dependency's question reads now (#sepal/recipe/calculation/freshness).
    dependencyEvidence$: ({dependency, question}) =>
        postJson$('/api/gee/dependencyEvidence', {
            body: {dependency, question}
        }),

    landsatProductId$: ({sceneId}) =>
        get$('/api/gee/landsatProductId', {
            query: {
                sceneId
            },
            retry: {
                maxRetries: 0
            }
        }),
}
