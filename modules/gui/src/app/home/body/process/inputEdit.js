import _ from 'lodash'

// The edit of a recipe's inputs - one applied or removed - as a pure function of the recipe: {recipe: the recipe as the
// edit leaves it, modelPaths: the model paths the edit writes}. The paths are fixed by the edit and the policy, not by
// what changed, so a value equal to the saved one is still written.
//
// `references` is the recipe type's policy for what reads its inputs (its `inputReferences` declaration), or none:
// `follow({model, images, previousImages})` gives {updates: [{path, value}], images?}. It reads the inputs with every
// input of the edit's imageId edited (`images`) against those before it (`previousImages`). It returns `images` where it
// owns the saved input list; otherwise the list is the editor's, which edits the first input of the imageId alone. A
// legacy recipe may hold several inputs of one imageId.
//
// An applied input is written by the form editing it, so the list is written here only where a policy owns it; a removal
// is written by nothing else.

export const inputEdit = (recipe, edit, references) => {
    const previousImages = recipe.model.inputImagery?.images || []
    const followed = references?.follow({
        model: recipe.model, images: editedInputs(previousImages, edit, {every: true}), previousImages
    }) || {}
    const updates = followed.updates || []
    const images = followed.images || editedInputs(previousImages, edit, {every: false})
    const model = [...updates, {path: 'inputImagery.images', value: images}]
        .reduce((model, {path, value}) => _.setWith(_.clone(model), path, value, _.clone), recipe.model)
    return {
        recipe: {...recipe, model},
        modelPaths: [
            ...(followed.images || edit.type === 'REMOVE' ? ['inputImagery.images'] : []),
            ...updates.map(({path}) => path)
        ]
    }
}

// The inputs as the edit leaves them, the edit applying to every input of its imageId or to the first alone.
const editedInputs = (images, edit, {every}) => {
    const imageId = edit.type === 'REMOVE' ? edit.imageId : edit.image.imageId
    const first = images.findIndex(input => input.imageId === imageId)
    const targeted = (input, index) => input.imageId === imageId && (every || index === first)
    return edit.type === 'REMOVE'
        ? images.filter((input, index) => !targeted(input, index))
        : first < 0 ? [...images, edit.image] : images.map((input, index) => targeted(input, index) ? edit.image : input)
}
