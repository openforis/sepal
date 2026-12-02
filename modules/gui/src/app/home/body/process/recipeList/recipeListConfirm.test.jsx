import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const {crudItems} = vi.hoisted(() => ({crudItems: []}))

vi.mock('~/connect', () => ({connect: () => Component => Component}))
vi.mock('~/store', () => ({select: () => undefined}))
vi.mock('~/translate', () => ({msg: (key, values) => values?.count === undefined ? key : `${values.count} ${key}`}))
vi.mock('~/widget/listItem', () => ({ListItem: ({children}) => children}))
vi.mock('~/widget/crudItem', () => ({
    CrudItem: props => {
        crudItems.push(props)
        return null
    }
}))
vi.mock('../recipeTypeRegistry', () => ({
    getRecipeType: type => ({labels: {name: `${type} recipe`}})
}))

import {RecipeListConfirm} from './recipeListConfirm'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const KENYA = {id: 'kenya', name: 'Kenya', parentId: null}
const Y2024 = {id: '2024', name: '2024', parentId: 'kenya'}
const MOSAICS = {id: 'mosaics', name: 'Mosaics', parentId: '2024'}
const folders = [KENYA, Y2024, MOSAICS]

const IN_KENYA = {id: 'r3', name: 'kenya_draft', type: 'CCDC', folderId: 'kenya', updateTime: '2026-01-03'}
const IN_2024 = {id: 'r1', name: 'nairobi_mosaic', type: 'MOSAIC', folderId: '2024', updateTime: '2026-01-02'}
const IN_MOSAICS = {id: 'r4', name: 'mombasa_mosaic', type: 'MOSAIC', folderId: 'mosaics', updateTime: '2026-01-04'}
const AT_ROOT = {id: 'r2', name: 'loose_draft', type: 'MOSAIC', folderId: null, updateTime: '2026-01-01'}
const recipes = [IN_KENYA, IN_2024, IN_MOSAICS, AT_ROOT]

const recipeItem = recipe => ({kind: 'recipe', id: recipe.id, recipe})
const folderItem = folder => ({kind: 'folder', id: folder.id, folder})

let mounted

const mount = props => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(<RecipeListConfirm folders={folders} recipes={recipes} {...props}/>))
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
    })
}

const itemFor = title => crudItems.find(props => props.title === title)

// A folder row is the only one without a title: a recipe row names its type there.
const folderRow = () => crudItems.find(props => !props.title)

beforeEach(() => {
    mounted = []
    crudItems.length = 0
})

afterEach(() => {
    mounted.forEach(unmount => unmount())
})

describe('RecipeListConfirm', () => {
    it('names the type, and gives the whole path down to the recipe', () => {
        mount({items: [recipeItem(IN_2024)]})

        expect(itemFor('MOSAIC recipe').description).toBe('/Kenya/2024/nairobi_mosaic')
    })

    it('starts the path of a recipe in no folder with the root alone', () => {
        mount({items: [recipeItem(AT_ROOT)]})

        expect(itemFor('MOSAIC recipe').description).toBe('/loose_draft')
    })

    it('the dialog shows what goes with a folder at all levels', () => {
        mount({items: [folderItem(KENYA)]})

        expect(folderRow().description).toBe(KENYA.name)
        expect(folderRow().metadata).toBe('2 process.folder.folderCount · 3 process.folder.description')
    })

    it('lets a row be chosen', () => {
        const onSelect = vi.fn()
        mount({items: [recipeItem(AT_ROOT)], isSelected: () => true, onSelect})

        itemFor('MOSAIC recipe').onSelect()

        expect(itemFor('MOSAIC recipe').selected).toBe(true)
        expect(onSelect).toHaveBeenCalledWith(AT_ROOT.id)
    })
})
