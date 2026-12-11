import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, describe, expect, it} from 'vitest'

import * as assetView from '~/app/home/body/browse/assets/assetCombo'
import {initStore} from '~/store'
import {FormContext} from '~/widget/form/context'
import {stubPanelFunctions} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

// The date representation of a segments asset is configuration. The asset's own property is where it starts,
// and reopening a saved recipe is not a reason to start over: a recipe saved with Julian days must not be
// rewritten to whatever the asset says the next time its panel is opened.

const reads = []
stubMessages(key => key)
stubPanelFunctions(assetView, {AssetCombo: props => {
    reads.push(props)
    return null
}})

const {AssetSection} = await import('~/app/home/body/process/recipe/ccdcSlice/panels/source/assetSection')

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const CCDC_BANDS = [{id: 'ndvi_coefs'}, {id: 'ndvi_rmse'}, {id: 'ndvi_magnitude'}]

const metadataOf = dateFormat => ({bands: CCDC_BANDS, properties: {dateFormat}})

let root, container, restoreStore

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    reads.length = 0
})

// Mounts the panel over inputs a test can read and replace, and answers as the asset combo does when its read lands.
const panel = async ({asset, dateFormat} = {}) => {
    const inputs = {
        asset: {value: asset, set: value => inputs.asset.value = value, setInvalid: () => {}},
        dateFormat: {value: dateFormat, set: value => inputs.dateFormat.value = value}
    }
    const store = createStore(state => state ?? {})
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(<Provider store={store}><FormContext form={{getErrorMessage: () => undefined}}><AssetSection inputs={inputs}/></FormContext></Provider>))
    const loaded = async answer => act(async () => reads.at(-1).onLoaded(answer))
    return {inputs, loaded}
}

describe('reopening a panel on the asset it already had', () => {
    it('keeps the configured date representation', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/segments', dateFormat: 0})

        await loaded({asset: 'users/x/segments', metadata: metadataOf(2)})

        expect(inputs.dateFormat.value).toBe(0)
    })

    it('takes the asset\'s own when nothing was configured', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/segments'})

        await loaded({asset: 'users/x/segments', metadata: metadataOf(2)})

        expect(inputs.dateFormat.value).toBe(2)
    })
})

describe('selecting a different asset', () => {
    it('takes the new asset\'s date representation', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/first', dateFormat: 0})
        inputs.asset.set('users/x/second')

        await loaded({asset: 'users/x/second', metadata: metadataOf(2)})

        expect(inputs.dateFormat.value).toBe(2)
    })

    // Zero is Julian days, a value, not an absence.
    it('takes a zero the new asset declares', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/first', dateFormat: 1})
        inputs.asset.set('users/x/second')

        await loaded({asset: 'users/x/second', metadata: metadataOf(0)})

        expect(inputs.dateFormat.value).toBe(0)
    })

    it('leaves what was configured when the new asset declares nothing', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/first', dateFormat: 1})
        inputs.asset.set('users/x/second')

        await loaded({asset: 'users/x/second', metadata: metadataOf(undefined)})

        expect(inputs.dateFormat.value).toBe(1)
    })
})

// Two reads can be in flight when a user changes their mind, and they need not answer in order.
describe('an answer about an asset the panel no longer names', () => {
    it('is ignored', async () => {
        const {inputs, loaded} = await panel({asset: 'users/x/second', dateFormat: 0})

        await loaded({asset: 'users/x/first', metadata: metadataOf(2)})

        expect(inputs.dateFormat.value).toBe(0)
    })
})
