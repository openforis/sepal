import _ from 'lodash'

const registry = []

// Every registration states whether its recipes are offered as images by the pickers that offer recipes as images -
// input imagery and a map layer's source. That is eligibility for those pickers, stated per type
// apart from what the type declares it outputs; it proves nothing about whether a recipe can be executed, and a type's
// capabilities, such as segments or historical statistics, are asked of separately. A registration lasts until the
// function returned withdraws it.
export const addRecipeType = recipeType => {
    if (typeof recipeType?.imageSource !== 'boolean') {
        throw new Error(`Recipe type ${recipeType?.id} must state whether it is an image source`)
    }
    registry.push(recipeType)
    return _.once(() => {
        const index = registry.indexOf(recipeType)
        if (index >= 0) {
            registry.splice(index, 1)
        }
    })
}

export const listRecipeTypes = () =>
    registry

export const getRecipeType = id =>
    registry.find(recipeType => recipeType.id === id)

export const getRecipeTypeName = id =>
    getRecipeType(id)?.labels.name

export const isImageSource = recipeType =>
    recipeType.imageSource

// AOI selection reads geometry, not image bands. Types excluded from image inputs may opt into that picker alone.
export const isGeometrySource = recipeType =>
    recipeType.geometrySource ?? recipeType.imageSource
