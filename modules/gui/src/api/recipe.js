import {deleteJson$, get$, postBinary$, postJson$} from '~/http-client'

import {moduleWebSocket$} from './ws.js'

// The move destination is a URL path segment, which can carry neither null nor an empty string (an
// empty segment falls through to POST /folder, which creates a folder). Ids are client-generated UUIDs,
// and the server refuses to create a folder with this literal id, so it can never collide with a real
// one. routes.js translates it back to SQL NULL.
const NO_FOLDER = 'none'

// A list write that applied but lost its answer would be refused when sent again, reporting a change that never
// happened, so moves, removals and restores are not retried.
const NO_RETRY = {maxRetries: 0}

export default {
    ws: () => moduleWebSocket$('recipe'),

    loadAll$: () =>
        get$('/api/processing-recipes'),

    save$: ({id, folderId, type, name, gzippedContents, expectedRevision}) =>
        postBinary$(`/api/processing-recipes/${id}`, {
            query: {folderId, type, name, ...(expectedRevision == null ? {} : {expectedRevision})},
            body: gzippedContents
        }),

    // recipes are {id, folderId}: the folder each is expected to be in now.
    move$: (recipes, folderId) =>
        postJson$(`/api/processing-recipes/folder/${folderId || NO_FOLDER}`, {
            body: {recipes},
            retry: NO_RETRY
        }),

    // folders are {id, name, parentId} as the tab saw them, and each goes with everything below it. recipes are
    // bare ids, or {id, folderId} to refuse the removal when a recipe is no longer in that folder. Answers
    // {folders, recipes, removedIds}: both lists, and the recipes this removal took.
    removeItems$: ({folders, recipes}) =>
        deleteJson$('/api/processing-recipes', {
            body: {folders, recipes},
            retry: NO_RETRY
        }),

    // folders and recipes are ids. Answers {folders, recipes}, both lists.
    restoreItems$: ({folders, recipes}) =>
        postJson$('/api/processing-recipes/restore', {
            body: {folders, recipes},
            retry: NO_RETRY
        }),

    load$: recipeId =>
        get$(`/api/processing-recipes/${recipeId}`),
}
