import {describe, expect, it} from 'vitest'

import {proposedDestination} from '~/app/home/body/process/recipe/retrieve/proposedDestination'

const RECIPE = 'classif'
const asset = {defaultField: 'defaultAssetFolder', root: 'projects/me/assets', recipeName: RECIPE}
const workspace = {defaultField: 'defaultWorkspaceFolder', root: 'downloads', recipeName: RECIPE}

describe('proposedDestination', () => {
    it('places the folders below an ancestor under the destination that ancestor remembers', () => {
        const kenya = folder('kenya', {name: 'Kenya', defaultAssetFolder: 'users/me/kenya_exports'})
        const year = folder('2024', {parentId: kenya.id})

        const destination = proposedDestination({...asset, folders: [kenya, year], folderId: year.id})

        expect(destination).toBe('users/me/kenya_exports/2024/classif')
    })

    it('prefers the destination the recipe\'s own folder remembers over an ancestor\'s', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports'})
        const year = folder('2024', {parentId: kenya.id, defaultAssetFolder: 'users/me/kenya_2024'})

        const destination = proposedDestination({...asset, folders: [kenya, year], folderId: year.id})

        expect(destination).toBe('users/me/kenya_2024/classif')
    })

    it('keeps every folder between the recipe and a destination remembered two levels up', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports'})
        const year = folder('2024', {parentId: kenya.id})
        const mosaics = folder('mosaics', {name: 'Mosaics', parentId: year.id})

        const destination = proposedDestination({...asset, folders: [kenya, year, mosaics], folderId: mosaics.id})

        expect(destination).toBe('users/me/kenya_exports/2024/Mosaics/classif')
    })

    it('places the whole folder path under the root when no folder remembers a destination', () => {
        const kenya = folder('kenya', {name: 'Kenya'})
        const tanzania = folder('tanzania', {name: 'Tanzania'})
        const kenya2024 = folder('kenya-2024', {name: '2024', parentId: kenya.id})
        const tanzania2024 = folder('tanzania-2024', {name: '2024', parentId: tanzania.id})
        const folders = [kenya, tanzania, kenya2024, tanzania2024]

        expect(proposedDestination({...asset, folders, folderId: kenya2024.id}))
            .toBe(`${asset.root}/Kenya/2024/classif`)
        expect(proposedDestination({...workspace, folders, folderId: tanzania2024.id}))
            .toBe('downloads/Tanzania/2024/classif')
    })

    it('counts only a remembered destination of the kind proposed', () => {
        const kenya = folder('kenya', {name: 'Kenya', defaultWorkspaceFolder: 'kenya/exports'})
        const year = folder('2024', {parentId: kenya.id})
        const folders = [kenya, year]

        expect(proposedDestination({...workspace, folders, folderId: year.id})).toBe('kenya/exports/2024/classif')
        expect(proposedDestination({...asset, folders, folderId: year.id})).toBe(`${asset.root}/Kenya/2024/classif`)
    })

    it('makes folder names safe as path segments', () => {
        const eastAfrica = folder('east-africa', {name: 'East Africa'})

        const destination = proposedDestination({...workspace, folders: [eastAfrica], folderId: eastAfrica.id})

        expect(destination).toBe('downloads/East_Africa/classif')
    })

    it('places a recipe at the root directly under the root', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports'})

        const destination = proposedDestination({...asset, folders: [kenya], folderId: null})

        expect(destination).toBe(`${asset.root}/classif`)
    })

    it('places a recipe under the root while its folder is not listed', () => {
        expect(proposedDestination({...asset, folders: [], folderId: 'removed'})).toBe(`${asset.root}/classif`)
        expect(proposedDestination({...asset, folders: undefined, folderId: 'kenya'})).toBe(`${asset.root}/classif`)
    })

    it('proposes nothing when no folder remembers a destination and there is no root', () => {
        const kenya = folder('kenya')

        const destination = proposedDestination({...asset, root: undefined, folders: [kenya], folderId: kenya.id})

        expect(destination).toBeUndefined()
    })

    it('ends the walk at a parent that is not listed, keeping the folders below it', () => {
        const year = folder('2024', {parentId: 'removed'})

        const destination = proposedDestination({...asset, folders: [year], folderId: year.id})

        expect(destination).toBe(`${asset.root}/2024/classif`)
    })

    it('ends the walk where a parent chain loops, naming each folder once', () => {
        const first = folder('first', {name: 'First', parentId: 'second'})
        const second = folder('second', {name: 'Second', parentId: first.id})

        const destination = proposedDestination({...asset, folders: [first, second], folderId: first.id})

        expect(destination).toBe(`${asset.root}/Second/First/classif`)
    })
})

const folder = (id, fields = {}) => ({id, name: id, parentId: null, ...fields})
