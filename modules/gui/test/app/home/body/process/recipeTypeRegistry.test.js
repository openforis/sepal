import {describe, expect, it, onTestFinished} from 'vitest'

import {addRecipeType, getRecipeType} from '~/app/home/body/process/recipeTypeRegistry'

describe('withdrawing a recipe type registration', () => {
    it('removes the type from the registry', () => {
        const recipeType = {id: 'WITHDRAWN', imageSource: true}
        const withdraw = addRecipeType(recipeType)

        withdraw()

        expect(getRecipeType(recipeType.id)).toBeUndefined()
    })

    it('removes only its own registration, however often it is called', () => {
        const recipeType = {id: 'REGISTERED_TWICE', imageSource: true}
        const withdrawFirst = addRecipeType(recipeType)
        onTestFinished(addRecipeType(recipeType))

        withdrawFirst()
        withdrawFirst()

        expect(getRecipeType(recipeType.id)).toBe(recipeType)
    })
})
