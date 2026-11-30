import {map} from 'rxjs'

export const recipePersistence = (api, encode$) => ({
    load$: id => api.load$(id),
    prepare$: ({recipe, expectedRevision}) => encode$(recipe).pipe(
        map(gzippedContents => ({
            id: recipe.id,
            projectId: recipe.projectId,
            type: recipe.type,
            name: recipe.title || recipe.placeholder,
            gzippedContents,
            expectedRevision
        }))
    ),
    send$: prepared => api.save$(prepared)
})
