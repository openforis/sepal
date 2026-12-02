import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const {crudItemProps} = vi.hoisted(() => ({crudItemProps: []}))
vi.mock('~/widget/crudItem', () => ({
    CrudItem: props => {
        crudItemProps.push(props)
        return null
    }
}))
vi.mock('~/widget/listItem', () => ({ListItem: ({children}) => children}))
vi.mock('~/translate', () => ({msg: key => key}))

import {DropTargetContext} from './dropTargetContext'
import {RecipeItem} from './recipeItem'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const recipe = {id: 'r1', name: 'nairobi_mosaic', type: 'MOSAIC', updateTime: '2026-01-01T00:00:00Z'}

let mounted

const mount = (props, drag = null) => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(
        <DropTargetContext.Provider value={drag}>
            <RecipeItem {...props}/>
        </DropTargetContext.Provider>
    ))
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
    })
}

const lastProps = () => crudItemProps[crudItemProps.length - 1]

const textOf = node => {
    const element = document.createElement('div')
    const root = createRoot(element)
    act(() => root.render(node))
    const text = element.textContent
    act(() => root.unmount())
    return text
}

beforeEach(() => {
    mounted = []
    crudItemProps.length = 0
})

afterEach(() => {
    mounted.forEach(unmount => unmount())
})

describe('RecipeItem', () => {
    it('names the type, and puts the recipe name in the description', () => {
        mount({recipe, typeName: 'Optical mosaic', path: '', onClick: () => {}})

        expect(lastProps().title).toBe('Optical mosaic')
        expect(lastProps().description).toBe('nairobi_mosaic')
    })

    it('stands two lines tall when its type is unknown', () => {
        mount({recipe, path: '', onClick: () => {}})

        expect(lastProps().title).toBeUndefined()
        expect(lastProps().lines).toBe(2)
    })

    it('shows no path while browsing a folder', () => {
        mount({recipe, typeName: 'Optical mosaic', path: '', onClick: () => {}})

        expect(lastProps().description).toBe('nairobi_mosaic')
    })

    // The path rides in the description rather than the metadata slot: only the description is
    // highlighted, and it sits on the left where the search match is actually readable.
    it('leads the description with the folder path when given one', () => {
        mount({recipe, typeName: 'Optical mosaic', path: 'Kenya/2024', onClick: () => {}})

        expect(lastProps().description).toBe('Kenya/2024/nairobi_mosaic')
        expect(lastProps().metadata).toBeUndefined()
    })

    it('gives the whole path on hover, as the row may cut it', () => {
        mount({recipe, typeName: 'Optical mosaic', path: 'Kenya/2024', onClick: () => {}})

        expect(textOf(lastProps().descriptionTooltip)).toBe('/Kenya/2024/nairobi_mosaic')
    })

    it('keeps its path to itself while a drag passes over it', () => {
        mount({recipe, typeName: 'Optical mosaic', path: 'Kenya/2024', onClick: () => {}}, {target: null})

        expect(lastProps().descriptionTooltip).toBeUndefined()
    })

    it('offers selection instead of the row actions while editing', () => {
        mount({recipe, typeName: 'Optical mosaic', path: '', edit: true, selected: true,
            onClick: () => {}, onSelect: () => {}, onRemove: () => {}, onDuplicate: () => {}})

        expect(lastProps().selected).toBe(true)
        expect(lastProps().onSelect).toBeInstanceOf(Function)
        expect(lastProps().onRemove).toBeUndefined()
        expect(lastProps().onDuplicate).toBeUndefined()
    })
})
