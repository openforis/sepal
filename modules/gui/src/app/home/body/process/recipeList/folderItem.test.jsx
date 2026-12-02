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

import {FolderItem} from './folderItem'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const folder = {id: 'kenya', name: 'Kenya'}

let mounted

const mount = props => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(<FolderItem {...props}/>))
    mounted.push(() => {
        act(() => root.unmount())
        container.remove()
    })
}

const lastProps = () => crudItemProps[crudItemProps.length - 1]

beforeEach(() => {
    mounted = []
    crudItemProps.length = 0
})

afterEach(() => {
    mounted.forEach(unmount => unmount())
})

describe('FolderItem', () => {
    it('names the folder, with both counts when it has subfolders', () => {
        mount({folder, counts: {folders: 2, recipes: 4}, onClick: () => {}})

        expect(lastProps().title).toBeUndefined()
        expect(lastProps().description).toBe('Kenya')
        expect(lastProps().metadata).toBe('process.folder.folderCount · process.folder.description')
    })

    it('gives the whole name on hover, as the row may cut it', () => {
        mount({folder, counts: {folders: 0, recipes: 0}, onClick: () => {}})

        expect(lastProps().descriptionTooltip.props.path).toBe('Kenya')
    })

    it('says where a folder found by a search is', () => {
        mount({folder, path: 'Africa', counts: {folders: 0, recipes: 0}, onClick: () => {}})

        expect(lastProps().description).toBe('Africa/Kenya')
    })

    it('stands as tall as a recipe row, without a title', () => {
        mount({folder, counts: {folders: 0, recipes: 0}, onClick: () => {}})

        expect(lastProps().title).toBeUndefined()
        expect(lastProps().lines).toBe(2)
    })

    it('omits the folder count on a leaf folder', () => {
        mount({folder, counts: {folders: 0, recipes: 4}, onClick: () => {}})

        expect(lastProps().metadata).toBe('process.folder.description')
    })

    it('offers edit and remove when handlers are given', () => {
        mount({folder, counts: {folders: 0, recipes: 0}, onClick: () => {}, onEdit: () => {}, onRemove: () => {}})

        expect(lastProps().onEdit).toBeInstanceOf(Function)
        expect(lastProps().onRemove).toBeInstanceOf(Function)
    })

    it('hands the folder to removal at once, with no confirmation of its own', () => {
        const onRemove = vi.fn()
        mount({folder, counts: {folders: 0, recipes: 0}, onClick: () => {}, onRemove})

        lastProps().onRemove()

        expect(lastProps().unsafeRemove).toBe(true)
        expect(lastProps().removeMessage).toBeUndefined()
        expect(onRemove).toHaveBeenCalledWith(folder)
    })

    it('offers neither edit nor remove without handlers', () => {
        mount({folder, counts: {folders: 0, recipes: 0}, onClick: () => {}})

        expect(lastProps().onEdit).toBeUndefined()
        expect(lastProps().onRemove).toBeUndefined()
    })
})
