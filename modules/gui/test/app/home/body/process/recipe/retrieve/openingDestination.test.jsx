import {NEVER} from 'rxjs'
import {afterEach, describe, expect, it} from 'vitest'

import {AssetDestination} from '~/app/home/body/process/recipe/retrieve/assetDestination'
import {WorkspaceDestination} from '~/app/home/body/process/recipe/retrieve/workspaceDestination'
import {Form} from '~/widget/form'
import {withForm} from '~/widget/form/form'
import {guiRoot} from '~test/guiRoot.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {PanelRecipe} from '../../recipeSession/activatePanel.test.fixtures'
import {stubPanelApi} from '../../recipeSession/panelDependencies.test.fixtures'
import {disposeInstalledSessions, installStore} from '../../recipeSession/recipeSession.test.fixtures'

stubMessages(key => key)
stubPanelApi(() => ({
    gee: {assetMetadata$: () => NEVER},
    userFiles: {listFiles$: () => NEVER}
}))

const ASSET_ROOT = 'projects/me/assets'

describe('an asset destination opening empty', () => {
    it('proposes the folders below an ancestor under the asset destination it remembers, as a valid asset id', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports', defaultWorkspaceFolder: 'kenya/files'})
        const year = folder('2024', {parentId: kenya.id})

        mount(AssetDestination, {folders: [kenya, year], folderId: year.id, recipeName: 'Kenya classif'})

        expect(destinationValue()).toBe('users/me/kenya_exports/2024/Kenya_classif')
    })

    it('proposes the recipe under the first asset root while the folder list has not loaded', () => {
        mount(AssetDestination, {folders: undefined, folderId: 'kenya', recipeName: 'classif'})

        expect(destinationValue()).toBe(`${ASSET_ROOT}/classif`)
    })
})

describe('a workspace destination opening empty', () => {
    it('proposes the folders below an ancestor under the workspace destination it remembers', () => {
        const kenya = folder('kenya', {defaultAssetFolder: 'users/me/kenya_exports', defaultWorkspaceFolder: 'kenya/files'})
        const year = folder('2024', {parentId: kenya.id})

        mount(WorkspaceDestination, {folders: [kenya, year], folderId: year.id, recipeName: 'classif'})

        expect(destinationValue()).toBe('kenya/files/2024/classif')
    })
})

const folder = (id, fields = {}) => ({id, name: id, parentId: null, ...fields})

const DestinationForm = withForm({fields: {destination: new Form.Field(), strategy: new Form.Field()}})(
    ({Destination, inputs: {destination, strategy}}) => Destination === AssetDestination
        ? <AssetDestination label='Destination' type='Image' assetInput={destination} strategyInput={strategy}/>
        : <WorkspaceDestination label='Destination' workspacePathInput={destination}/>
)

let root

afterEach(() => root?.dispose())

const mount = (Destination, {folders, folderId, recipeName}) => {
    const id = 'recipe'
    root = guiRoot({
        process: {folders, loadedRecipes: {[id]: {id, title: recipeName, folderId}}, tabs: []},
        assets: {roots: [ASSET_ROOT]},
        user: {currentUser: {}}
    }, store => {
        installStore(store, {load$: () => NEVER})
        return disposeInstalledSessions
    })
    root.render(
        <PanelRecipe id={id}>
            <DestinationForm Destination={Destination}/>
        </PanelRecipe>
    )
}

const destinationValue = () => root.container.querySelector('input').value
