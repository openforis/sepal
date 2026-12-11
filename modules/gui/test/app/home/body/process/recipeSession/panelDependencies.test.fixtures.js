import {afterAll, afterEach, beforeAll, beforeEach, vi} from 'vitest'

import api, {setApi} from '~/apiRegistry'
import {addRecipeType} from '~/app/home/body/process/recipeTypeRegistry'

export const registerPanelRecipeTypes = build => {
    const unregister = []
    beforeEach(() => {
        build().forEach(type => unregister.push(addRecipeType({imageSource: true, ...type})))
    })
    afterEach(() => unregister.splice(0).reverse().forEach(release => release()))
}

export const stubPanelFunctions = (target, functions) => {
    const spies = []
    beforeEach(() => {
        Object.entries(functions).forEach(([name, implementation]) => {
            spies.push(vi.spyOn(target, name).mockImplementation(implementation))
        })
    })
    afterEach(() => spies.splice(0).reverse().forEach(spy => spy.mockRestore()))
}

export const stubPanelApi = build => {
    const saved = new Map()
    beforeAll(async () => {
        const ports = await build()
        Object.keys(ports).forEach(key => saved.set(key, Object.getOwnPropertyDescriptor(api, key)))
        setApi(ports)
    })
    afterAll(() => {
        for (const [key, descriptor] of saved) {
            if (descriptor) {
                Object.defineProperty(api, key, descriptor)
            } else {
                delete api[key]
            }
        }
        saved.clear()
    })
}
