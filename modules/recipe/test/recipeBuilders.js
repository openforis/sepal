import assert from 'node:assert/strict'

export const aRecipe = (over = {}) => ({
    id: A_RECIPE_ID, owner: OWNER, name: 'A recipe', type: 'MOSAIC', folderId: null,
    typeVersion: OUTDATED_TYPE_VERSION, content: aRecipeContent(),
    ...over
})

export const aFolder = (over = {}) => ({
    id: A_FOLDER_ID, owner: OWNER, name: 'A folder', parentId: null,
    defaultAssetFolder: null, defaultWorkspaceFolder: null, ...over
})

export const aRecipeContent = (over = {}) => ({model: {source: 'LANDSAT'}, ...over})

// Three levels; what the tests hide sits two levels below the folder that is removed.
export const aBranch = async folderRepository => {
    const store = async over => {
        const folder = aFolder(over)
        await folderRepository.createFolder(folder)
        return {id: folder.id, name: folder.name.trim(), parentId: folder.parentId ?? null}
    }
    const gone = await store({id: 'gone', name: 'Gone'})
    const mid = await store({id: 'mid', name: 'Mid', parentId: gone.id})
    const deep = await store({id: 'deep', name: 'Deep', parentId: mid.id})
    return {gone, mid, deep}
}

export const removeFromList = async (placementRepository, folder) => {
    const result = await placementRepository.removeItems({
        owner: OWNER, folders: [{id: folder.id, name: folder.name, parentId: folder.parentId}], recipes: []
    })
    assert.equal(result.outcome, 'removed')
}

export const A_RECIPE_ID = 'a-recipe'
export const A_FOLDER_ID = 'a-folder'
export const DESTINATION_FOLDER_ID = 'destination-folder'
export const OWNER = 'bob'
export const ANOTHER_OWNER = 'alice'
export const OUTDATED_TYPE_VERSION = 3
