import _ from 'lodash'

import {inputSourceKey} from '#sepal/recipe/source/inputImagery'
import {inputEdit} from '~/app/home/body/process/inputEdit'
import {recipeActionBuilder, recipePath} from '~/app/home/body/process/recipe'
import {commitRecipe} from '~/app/home/body/process/recipe/editing/derivedResult'
import {getRecipeType} from '~/app/home/body/process/recipeTypeRegistry'
import {selectFrom} from '~/stateUtils'
import {select} from '~/store'

export {inputSourceKey}

// The sources an input may not take: those of the recipe's other inputs. An input keeps the source it was saved with,
// even where another input shares it, so leaving it unchanged refuses nothing.
export const otherInputSources = (images, imageId) => {
    const ownKey = inputSourceKey(images.find(image => image.imageId === imageId) || {})
    return _.uniq(images
        .filter(image => image.imageId !== imageId)
        .map(inputSourceKey)
        .filter(key => key && key !== ownKey))
}

export const isTakenSource = (otherSources, type, id) =>
    (otherSources || []).includes(inputSourceKey({type, id}))

export const DUPLICATE_SOURCE = 'process.panels.inputImagery.form.duplicateSource'

// What the lists of inputs call each one, {[imageId]: name}: a recipe by the name the recipe listing holds for it, or
// else the title of the recipe as the session has it loaded, and anything else - an asset, or a recipe known by neither -
// by its source id. A recipe the listing does not hold is not established to be gone or unreadable, so it is still shown,
// to be edited or removed; a variable alias an input is given is not its name.
export const inputImageNames = (state, images) => Object.fromEntries((images || []).map(image => [
    image.imageId,
    image.type === 'RECIPE_REF'
        ? selectFrom(state, ['process.recipes', {id: image.id}])?.name || selectFrom(state, ['process.loadedRecipes', image.id, 'title']) || image.id
        : image.id
]))

// A field predicate refusing a source of the given type that another input takes, read from the form's otherSources.
export const isFreeSource = type =>
    (id, {otherSources}) => !isTakenSource(otherSources, type, id)

// The form editing an input learns the other inputs' sources as where its otherSources started: knowing them edits
// nothing.
export const adoptOtherSources = (otherSources, images, imageId) => {
    const others = otherInputSources(images || [], imageId)
    if (!_.isEqual(otherSources.value, others)) {
        otherSources.setInitialValue(others)
    }
}

// Applied atomically with the input by RecipeFormPanel.additionalUpdates, never while editing or cancelling it.
export const appliedInputImageUpdates = (recipeId, image) => {
    const {recipe, modelPaths} = editedInputs(recipeId, {type: 'APPLY', image})
    return modelPaths.map(path => ({path: `model.${path}`, value: selectFrom(recipe.model, path)}))
}

export const removeInputImage = (recipeId, imageToRemove) => {
    const {recipe, modelPaths} = editedInputs(recipeId, {type: 'REMOVE', imageId: imageToRemove.imageId})
    const builder = recipeActionBuilder(recipeId)('REMOVE_INPUT_IMAGE', {imageToRemove})
    modelPaths.forEach(path => builder.set(['model', path], selectFrom(recipe.model, path)))
    return commitRecipe(recipePath(recipeId), builder.del(['ui.inputImagery.images', {imageId: imageToRemove.imageId}]))
}

const editedInputs = (recipeId, edit) => {
    const recipe = select(recipePath(recipeId))
    return inputEdit(recipe, edit, getRecipeType(recipe.type)?.inputReferences)
}
