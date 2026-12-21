import {describe, expect, it} from 'vitest'

import {
    asDragged, branchCounts, branchOf, canDropInto, childFolders, folderCounts, folderPath, folderPathLabel,
    folderRecipes, isSelfOrDescendant, locationPath, nearestListedFolderId, placedFolderId, placedRecipes, ROOT,
    searchFolderId, searchHighlight, searchTree, searchValues, splitByNameClash, topMostItems
} from '~/app/home/body/process/recipeList/recipeTree'

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const MOZAMBIQUE = {id: 'mozambique', name: 'Mozambique', parentId: null}
const Y2024 = {id: '2024', name: '2024', parentId: 'kenya'}
const MOSAICS = {id: 'mosaics', name: 'Mosaics', parentId: '2024'}

const folders = [MOSAICS, KENYA, Y2024, MOZAMBIQUE]

const AT_ROOT = {id: 'r1', name: 'loose_draft', type: 'MOSAIC', folderId: null}
const IN_KENYA = {id: 'r2', name: 'nairobi', type: 'CCDC', folderId: 'kenya'}
const IN_2024 = {id: 'r3', name: 'rift_timeseries', type: 'TIME_SERIES', folderId: '2024'}

const recipes = [AT_ROOT, IN_KENYA, IN_2024]

const ids = items => items.map(({id}) => id)

describe('childFolders', () => {
    it('lists root folders by name when asked for the root', () => {
        expect(ids(childFolders(folders, ROOT))).toEqual(['kenya', 'mozambique'])
    })

    it('lists a folder\'s own children', () => {
        expect(ids(childFolders(folders, 'kenya'))).toEqual(['2024'])
    })

    it('returns nothing for a leaf folder', () => {
        expect(childFolders(folders, 'mosaics')).toEqual([])
    })

    it('treats a folder whose parent is an empty string as a root folder', () => {
        const legacy = {id: 'legacy', name: 'Legacy', parentId: ''}
        expect(ids(childFolders([legacy, Y2024], ROOT))).toEqual(['legacy'])
    })
})

describe('folderRecipes', () => {
    it('treats a recipe with no folder as living at the root', () => {
        expect(ids(folderRecipes(recipes, ROOT))).toEqual(['r1'])
    })

    it('lists the recipes of one folder only', () => {
        expect(ids(folderRecipes(recipes, 'kenya'))).toEqual(['r2'])
    })

    it('treats a recipe whose folder is an empty string as living at the root', () => {
        const legacy = {id: 'r0', name: 'legacy_draft', type: 'MOSAIC', folderId: ''}
        expect(ids(folderRecipes([legacy, IN_KENYA], ROOT))).toEqual(['r0'])
    })
})

// A recipe can name a folder that is not listed: its folder, or one above it, is removed, and the server
// hides it.
describe('placedRecipes', () => {
    const LOST = {id: 'r4', name: 'orphan', type: 'MOSAIC', folderId: 'removed'}

    it('leaves out a recipe whose folder is not listed', () => {
        const placed = placedRecipes(folders, [...recipes, LOST])

        expect(ids(placed)).toEqual(ids(recipes))
    })

    it('leaves every recipe where it says it is while the folders are not loaded', () => {
        expect(placedRecipes(undefined, [...recipes, LOST])).toEqual([...recipes, LOST])
    })

    it('hands back the same recipes when none has lost its folder', () => {
        expect(placedRecipes(folders, recipes)).toBe(recipes)
    })
})

describe('placedFolderId', () => {
    it('gives the folder of a recipe in one that exists', () => {
        expect(placedFolderId(folders, 'kenya')).toBe('kenya')
    })

    it('gives the root for a folder that is gone', () => {
        expect(placedFolderId(folders, 'removed')).toBe(ROOT)
    })

    it('gives the folder named while the folders are not loaded', () => {
        expect(placedFolderId(undefined, 'kenya')).toBe('kenya')
    })
})

describe('folderPath', () => {
    it('is empty at the root', () => {
        expect(folderPath(folders, ROOT)).toEqual([])
    })

    it('runs from the outermost folder to the one asked for', () => {
        expect(folderPath(folders, 'mosaics')).toEqual([
            {id: 'kenya', name: 'Kenya'}, {id: '2024', name: '2024'}, {id: 'mosaics', name: 'Mosaics'}
        ])
    })

    it('is empty for a folder that no longer exists', () => {
        expect(folderPath(folders, 'deleted')).toEqual([])
    })
})

describe('folderPathLabel', () => {
    it('joins the path with a separator', () => {
        expect(folderPathLabel(folders, 'mosaics')).toBe('Kenya/2024/Mosaics')
    })

    it('is empty at the root', () => {
        expect(folderPathLabel(folders, ROOT)).toBe('')
    })

    it('reads relative to the folder given', () => {
        expect(folderPathLabel(folders, 'mosaics', 'kenya')).toBe('2024/Mosaics')
        expect(folderPathLabel(folders, 'kenya', 'kenya')).toBe('')
    })
})

describe('locationPath', () => {
    it('is a bare slash at the root', () => {
        expect(locationPath(folders, ROOT)).toBe('/')
    })

    it('starts the path of a folder from the root', () => {
        expect(locationPath(folders, 'mosaics')).toBe('/Kenya/2024/Mosaics')
    })

    it('ends with the names it is given, below the folder', () => {
        expect(locationPath(folders, 'kenya', 'nairobi')).toBe('/Kenya/nairobi')
        expect(locationPath(folders, ROOT, 'loose_draft')).toBe('/loose_draft')
    })

    // Where the tree shows a recipe whose folder is gone.
    it('starts at the root for a folder that is gone', () => {
        expect(locationPath(folders, 'removed', 'orphan')).toBe('/orphan')
    })

    it('leaves out the spaces around the slashes, but not those in a name', () => {
        expect(locationPath(folders, 'mosaics', 'rift timeseries')).toBe('/Kenya/2024/Mosaics/rift timeseries')
        expect(locationPath(folders, ROOT, 'loose_draft')).toBe('/loose_draft')
    })
})

describe('folderCounts', () => {
    it('counts direct children only', () => {
        expect(folderCounts(folders, recipes, 'kenya')).toEqual({folders: 1, recipes: 1})
    })

    it('counts the root\'s own folders and loose recipes', () => {
        expect(folderCounts(folders, recipes, ROOT)).toEqual({folders: 2, recipes: 1})
    })
})

describe('isSelfOrDescendant', () => {
    it('is true for the folder itself', () => {
        expect(isSelfOrDescendant(folders, 'kenya', 'kenya')).toBe(true)
    })

    it('is true for a folder nested below it', () => {
        expect(isSelfOrDescendant(folders, 'mosaics', 'kenya')).toBe(true)
    })

    it('is false for a sibling', () => {
        expect(isSelfOrDescendant(folders, 'mozambique', 'kenya')).toBe(false)
    })

    it('is false for the root', () => {
        expect(isSelfOrDescendant(folders, ROOT, 'kenya')).toBe(false)
    })
})

describe('searchTree', () => {
    it('finds folders anywhere in the tree by name', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['mosa']}).folders)).toEqual(['mosaics'])
    })

    it('finds recipes anywhere in the tree by their own name', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['nairobi']}).recipes)).toEqual(['r2'])
    })

    it('finds a recipe by a segment of the folder path holding it', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['kenya']}).recipes)).toEqual(['r2', 'r3'])
    })

    it('requires every search term to match', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['kenya', 'rift']}).recipes)).toEqual(['r3'])
        expect(ids(searchTree({folders, recipes, filterValues: ['kenya', 'nosuch']}).recipes)).toEqual([])
    })

    it('returns everything when nothing is searched for', () => {
        const {folders: matched, recipes: found} = searchTree({folders, recipes, filterValues: []})
        expect(ids(matched)).toEqual(['2024', 'kenya', 'mosaics', 'mozambique'])
        expect(ids(found)).toEqual(['r1', 'r2', 'r3'])
    })

    it('reaches down from the folder it is given, but never sideways or up', () => {
        const fromKenya = searchTree({folders, recipes, filterValues: [], folderId: 'kenya'})
        expect(ids(fromKenya.folders)).toEqual(['2024', 'mosaics'])
        expect(ids(fromKenya.recipes)).toEqual(['r2', 'r3'])

        const from2024 = searchTree({folders, recipes, filterValues: [], folderId: '2024'})
        expect(ids(from2024.folders)).toEqual(['mosaics'])
        expect(ids(from2024.recipes)).toEqual(['r3'])
    })

    it('leaves the folder being searched out of its own results', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['kenya'], folderId: 'kenya'}).folders)).toEqual([])
    })

    it('matches a recipe on the part of its path below the folder searched', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['2024'], folderId: 'kenya'}).recipes)).toEqual(['r3'])
    })

    it('does not match a recipe on an ancestor of the folder searched', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['kenya'], folderId: '2024'}).recipes)).toEqual([])
    })

    it('matches a word within one folder name of the path, never across two', () => {
        expect(ids(searchTree({folders, recipes, filterValues: ['ya20']}).recipes)).toEqual([])
    })

    it('finds a folder named in another script, in any case', () => {
        const kenya = {id: 'kenya-ru', name: 'Кения', parentId: null}

        expect(ids(searchTree({folders: [kenya], recipes: [], filterValues: searchValues('кения')}).folders))
            .toEqual([kenya.id])
    })

    it('finds a recipe by its pasted path from the root', () => {
        const pasted = locationPath(folders, IN_2024.folderId, IN_2024.name)

        expect(ids(searchTree({folders, recipes, filterValues: searchValues(pasted)}).recipes)).toEqual([IN_2024.id])
    })
})

describe('searchValues', () => {
    it('splits a pasted path into its names', () => {
        expect(searchValues('/Kenya/2024/mosaic')).toEqual(['Kenya', '2024', 'mosaic'])
    })

    it('keeps letters of every script and leaves out the rest', () => {
        expect(searchValues('- Кения, 地图 (2024)')).toEqual(['Кения', '地图', '2024'])
    })
})

describe('searchFolderId', () => {
    it('searches a path that starts with a separator from the root, wherever the list stands', () => {
        expect(searchFolderId('/Kenya/2024', MOZAMBIQUE.id)).toBe(ROOT)
    })

    it('searches other text from the open folder', () => {
        expect(searchFolderId('Kenya 2024', MOZAMBIQUE.id)).toBe(MOZAMBIQUE.id)
    })

    it('stays in the open folder for a separator alone, which searches for nothing', () => {
        expect(searchFolderId('/', MOZAMBIQUE.id)).toBe(MOZAMBIQUE.id)
    })
})

describe('searchHighlight', () => {
    const highlighted = (filterValue, text) => text.match(searchHighlight(searchValues(filterValue)))?.[0]

    it('marks a whole name whose text holds characters the search leaves out', () => {
        expect(highlighted('/DRAWN_POLYGONS/HANSEN_BOGOTA', 'DRAWN_POLYGONS')).toBe('DRAWN_POLYGONS')
        expect(highlighted('/DRAWN_POLYGONS/HANSEN_BOGOTA', 'HANSEN_BOGOTA')).toBe('HANSEN_BOGOTA')
    })

    it('marks a whole name that starts with another searched name', () => {
        expect(highlighted('/PYEO/PYEO_ERROR_S2_NBII/OPTICAL', 'PYEO_ERROR_S2_NBII')).toBe('PYEO_ERROR_S2_NBII')
    })

    it('marks a name in another script', () => {
        expect(highlighted('кения', 'Кения 2024')).toBe('Кения')
    })

    it('does not mark across a path separator', () => {
        expect(highlighted('ya2024', 'Kenya/2024')).toBeUndefined()
    })
})

describe('canDropInto', () => {
    const recipe = {kind: 'recipe', id: 'r1', folderId: 'kenya'}
    const folder = {kind: 'folder', id: 'kenya', folderId: null}

    it('accepts another folder for a recipe', () => {
        expect(canDropInto({folders, dragged: recipe, targetFolderId: '2024'})).toBe(true)
    })

    it('refuses the folder the recipe is already in', () => {
        expect(canDropInto({folders, dragged: recipe, targetFolderId: 'kenya'})).toBe(false)
    })

    it('refuses the root for a recipe already there, whichever empty value it holds', () => {
        expect(canDropInto({folders, dragged: {...recipe, folderId: null}, targetFolderId: ROOT})).toBe(false)
        expect(canDropInto({folders, dragged: {...recipe, folderId: ''}, targetFolderId: ROOT})).toBe(false)
    })

    it('refuses a folder into itself', () => {
        expect(canDropInto({folders, dragged: folder, targetFolderId: 'kenya'})).toBe(false)
    })

    it('refuses a folder into one of its own subfolders', () => {
        expect(canDropInto({folders, dragged: folder, targetFolderId: 'mosaics'})).toBe(false)
    })

    it('accepts a folder into another branch of the tree', () => {
        expect(canDropInto({folders, dragged: folder, targetFolderId: 'mozambique'})).toBe(true)
    })
})

describe('splitByNameClash', () => {
    it('keeps back a folder whose name the destination already holds, whatever the case', () => {
        const kenyaElsewhere = {id: 'kenya-2', name: 'KENYA', parentId: 'mozambique'}

        const [movable, clashing] = splitByNameClash({folders: [...folders, kenyaElsewhere], moving: [kenyaElsewhere], targetFolderId: ROOT})

        expect(ids(movable)).toEqual([])
        expect(ids(clashing)).toEqual([kenyaElsewhere.id])
    })

    it('keeps back a folder whose name differs from one in the destination only by the spaces around it', () => {
        const spaced = {id: 'spaced', name: ' kenya ', parentId: 'mozambique'}

        const [, clashing] = splitByNameClash({folders: [...folders, spaced], moving: [spaced], targetFolderId: ROOT})

        expect(ids(clashing)).toEqual([spaced.id])
    })

    it('keeps back the second of two folders of one name moving to the same place', () => {
        const first = {id: 'q1-a', name: 'Q1', parentId: 'kenya'}
        const second = {id: 'q1-b', name: 'q1', parentId: '2024'}

        const [movable, clashing] = splitByNameClash({folders: [...folders, first, second], moving: [first, second], targetFolderId: 'mozambique'})

        expect(ids(movable)).toEqual([first.id])
        expect(ids(clashing)).toEqual([second.id])
    })

    it('lets a folder be moved to where it already is', () => {
        const [movable] = splitByNameClash({folders, moving: [Y2024], targetFolderId: 'kenya'})

        expect(ids(movable)).toEqual([Y2024.id])
    })
})

describe('branchOf', () => {
    it('gives every folder and recipe below the folder at any depth, not the folder itself', () => {
        const branch = branchOf(folders, recipes, ['kenya'])

        expect(ids(branch.folders)).toEqual(expect.arrayContaining(['2024', 'mosaics']))
        expect(branch.folders).toHaveLength(2)
        expect(ids(branch.recipes)).toEqual(expect.arrayContaining(['r2', 'r3']))
        expect(branch.recipes).toHaveLength(2)
    })

    it('gives the branches of several folders together', () => {
        const branch = branchOf(folders, recipes, ['kenya', 'mozambique'])

        expect(ids(branch.folders)).toEqual(expect.arrayContaining(['2024', 'mosaics']))
        expect(branch.folders).toHaveLength(2)
    })

    it('stops on a parent chain that loops', () => {
        const looped = [{id: 'a', name: 'A', parentId: 'b'}, {id: 'b', name: 'B', parentId: 'a'}]

        expect(ids(branchOf(looped, [], ['a']).folders)).toEqual(['b'])
    })
})

describe('branchCounts', () => {
    it('counts the folders and recipes below a folder', () => {
        expect(branchCounts(folders, recipes, 'kenya')).toEqual({folders: 2, recipes: 2})
    })
})

describe('topMostItems', () => {
    const dragged = {
        folder: folder => asDragged({kind: 'folder', id: folder.id, folder}),
        recipe: recipe => asDragged({kind: 'recipe', id: recipe.id, recipe})
    }

    it('drops what a selected folder holds at any depth and keeps the rest in order', () => {
        const items = [
            dragged.recipe(IN_2024), dragged.folder(KENYA), dragged.folder(Y2024), dragged.recipe(IN_KENYA), dragged.folder(MOZAMBIQUE)
        ]

        expect(ids(topMostItems(folders, items))).toEqual(['kenya', 'mozambique'])
    })

    it('keeps a recipe whose folder is not selected', () => {
        const items = [dragged.folder(MOZAMBIQUE), dragged.recipe(IN_KENYA)]

        expect(ids(topMostItems(folders, items))).toEqual(['mozambique', 'r2'])
    })
})

describe('nearestListedFolderId', () => {
    const without = ids => folders.filter(({id}) => !ids.includes(id))

    it('gives the folder itself when it is listed', () => {
        expect(nearestListedFolderId(folders, folders, 'mosaics')).toBe('mosaics')
    })

    it('gives the parent of the removed folder for a folder two levels below it', () => {
        expect(nearestListedFolderId(folders, without(['2024', 'mosaics']), 'mosaics')).toBe('kenya')
    })

    it('gives the root for a removed top-level folder', () => {
        expect(nearestListedFolderId(folders, without(['kenya', '2024', 'mosaics']), 'mosaics')).toBe(ROOT)
    })

    it('answers a folder that is listed now, even when the previous folders did not hold it', () => {
        expect(nearestListedFolderId([], folders, 'mosaics')).toBe('mosaics')
    })

    it('gives the root for a folder the previous folders do not know', () => {
        expect(nearestListedFolderId(folders, folders, 'unknown')).toBe(ROOT)
    })
})
