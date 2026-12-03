import {describe, expect, it, vi} from 'vitest'

// The fields get what their HOCs would hand them; the rule itself is tested with proposedDestination.

vi.mock('~/compose', () => ({
    compose: Component => Component,
    composeHoC: () => Component => Component
}))
vi.mock('~/connect', () => ({connect: () => Component => Component}))
vi.mock('~/translate', () => ({msg: key => (Array.isArray(key) ? key.join('.') : key)}))
vi.mock('~/apiRegistry', () => ({default: {}}))

const {AssetDestination} = await import('./assetDestination')
const {WorkspaceDestination} = await import('./workspaceDestination')

const ASSET_ROOT = 'projects/me/assets'

describe('an asset destination opening empty', () => {
    it('proposes the folders below an ancestor under the asset destination it remembers, as a valid asset id', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports', defaultWorkspaceFolder: 'kenya/files'})
        const year = folder('2024', {parentId: kenya.id})
        const assetInput = input()

        mount(AssetDestination, {assetInput, folders: [kenya, year], folderId: year.id, recipeName: 'Kenya classif'})

        expect(assetInput.value).toBe('users/me/kenya_exports/2024/Kenya_classif')
    })

    it('proposes the recipe under the first asset root while the folder list has not loaded', () => {
        const assetInput = input()

        mount(AssetDestination, {assetInput, folders: undefined, folderId: 'kenya', recipeName: 'classif'})

        expect(assetInput.value).toBe(`${ASSET_ROOT}/classif`)
    })
})

describe('a workspace destination opening empty', () => {
    it('proposes the folders below an ancestor under the workspace destination it remembers', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports', defaultWorkspaceFolder: 'kenya/files'})
        const year = folder('2024', {parentId: kenya.id})
        const workspacePathInput = input()

        mount(WorkspaceDestination, {workspacePathInput, folders: [kenya, year], folderId: year.id, recipeName: 'classif'})

        expect(workspacePathInput.value).toBe('kenya/files/2024/classif')
    })
})

const folder = (id, fields = {}) => ({id, name: id, parentId: null, ...fields})

const input = () => ({
    value: null,
    set(value) {
        this.value = value
    },
    setInvalid: () => {}
})

const mount = (Destination, props) => {
    const destination = new Destination({
        assetRoots: [ASSET_ROOT],
        strategyInput: input(),
        addSubscription: subscription => subscription.unsubscribe(),
        ...props
    })
    destination.setState = state => Object.assign(destination.state, state)
    destination.componentDidMount()
}
