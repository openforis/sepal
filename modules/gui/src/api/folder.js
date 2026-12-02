import {get$, postJson$} from '~/http-client'

// A write that compares what it replaces, sent again after it applied but lost its answer, would be refused,
// reporting a change that never happened. No folder write is retried.
const NO_RETRY = {maxRetries: 0}

export default {
    loadAll$: () =>
        get$('/api/processing-recipes/folder'),

    create$: folder =>
        postJson$('/api/processing-recipes/folder', {
            body: folder,
            retry: NO_RETRY
        }),

    // name and parentId are each {from, to}, or undefined when unchanged.
    update$: (folderId, {name, parentId}) =>
        postJson$(`/api/processing-recipes/folder/${folderId}/update`, {
            body: {name, parentId},
            retry: NO_RETRY
        }),

    saveDefaults$: (folderId, {defaultAssetFolder, defaultWorkspaceFolder}) =>
        postJson$(`/api/processing-recipes/folder/${folderId}/defaults`, {
            body: {defaultAssetFolder, defaultWorkspaceFolder},
            retry: NO_RETRY
        })
}
