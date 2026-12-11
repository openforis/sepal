import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {of, Subject} from 'rxjs'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {Form} from '~/widget/form'
import {withForm} from '~/widget/form/form'
import {PortalContainer} from '~/widget/portal'
import {stubPanelApi} from '~test/app/home/body/process/recipeSession/panelDependencies.test.fixtures'
import {stubMessages} from '~test/stubMessages.test.fixtures'

import {hoveredTooltipLines} from './feedbackTooltip.test.fixtures'

// An asset chosen while the metadata of the one before it is still loading, in a form, over a real store. What is no
// longer selected is no longer loaded: giving up on it is not a failure, of it or of the asset chosen instead.

stubMessages(key => key)

let requests = []

stubPanelApi(() => ({
    gee: {
        // Answered when a test answers, as Earth Engine answers: later.
        assetMetadata$: ({asset}) => {
            const answer$ = new Subject()
            requests.push({id: asset, answer$})
            return answer$
        },
        datasets$: () => of({community: {datasets: [], matchingResults: 0}, gee: {datasets: [], matchingResults: 0}})
    }
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const LABEL = 'asset'
const ASSET_X = 'users/x/image-x'
const ASSET_Y = 'users/x/image-y'

let root, container, loaded, restoreStore

beforeEach(() => {
    requests = []
    loaded = []
    vi.useFakeTimers()
})

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    restoreStore?.()
    restoreStore = null
    vi.useRealTimers()
})

describe('an asset chosen while the previous one loads', () => {
    it('is loaded and left valid, while the previous one is given up on', async () => {
        await editAsset(ASSET_X)

        await selectAsset(ASSET_Y)
        await answer(ASSET_Y)

        expect(errors()).toEqual([])
        expect(loaded.map(({asset}) => asset)).toEqual([ASSET_Y])
    })

    it('is not described by a late answer about the previous one', async () => {
        await editAsset(ASSET_X)
        await selectAsset(ASSET_Y)
        await answer(ASSET_Y)

        await answer(ASSET_X)

        expect(errors()).toEqual([])
        expect(loaded.map(({asset}) => asset)).toEqual([ASSET_Y])
    })
})

const fields = {
    asset: new Form.Field().notBlank()
}

const AssetEditor = withForm({fields})(({inputs}) =>
    <Form.AssetCombo
        input={inputs.asset}
        label={LABEL}
        allowedTypes={['Image']}
        onLoaded={payload => loaded.push(payload)}/>
)

const editAsset = async asset => {
    const initialState = {
        assets: {user: [ASSET_X, ASSET_Y].map(id => ({id, type: 'Image', updateTime: 'T1'})), other: []},
        dimensions: {width: 1024, height: 768}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    restoreStore = initStore(store)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(
        <Provider store={store}>
            <EventShield>
                <PortalContainer/>
                <AssetEditor values={{asset}}/>
            </EventShield>
        </Provider>
    ))
    await settled()
}

const selectAsset = async id => {
    const input = field().querySelector('input')
    await act(async () => input.click())
    await act(async () => setValue(input, id))
    await act(async () => [...document.querySelectorAll('[data-hook="option"]')]
        .find(element => element.textContent.includes(id))
        .click())
    await settled()
}

const answer = async id => {
    const {answer$} = requests.filter(request => request.id === id).at(-1)
    await act(async () => {
        answer$.next({type: 'Image', bandNames: ['red'], bands: [{id: 'red'}], properties: {}})
        answer$.complete()
    })
    await settled()
}

const field = () => document.querySelector(`[data-label="${LABEL}"]`)

// What the field's label says of it as errors: the tooltip of the icon marking them.
const errors = () => {
    const icon = field().querySelector('[data-feedback="error"]')
    return icon ? hoveredTooltipLines(icon) : []
}

const setValue = (input, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
}

const settled = () => act(async () => {})
