import {act, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'
import {afterEach, expect, it} from 'vitest'

import {ALOS_2, SENTINEL_1} from '#sepal/recipe/radar/sensors'
import {Options} from '~/app/home/body/process/recipe/mosaic/panels/radarMosaicOptions/options'
import {defaultModel} from '~/app/home/body/process/recipe/radarMosaic/radarMosaicRecipe'
import {TranslationProvider} from '~/translate'
import {EventShield} from '~/widget/eventShield'
import {PortalContainer, PortalContext} from '~/widget/portal'
import {openPanel, PanelRecipe} from '~test/app/home/body/process/recipeSession/activatePanel.test.fixtures'
import {disposeInstalledSessions, installStore} from '~test/app/home/body/process/recipeSession/recipeSession.test.fixtures'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const RECIPE = 'radar-mosaic-1'
let root, container

afterEach(async () => {
    await act(async () => root?.unmount())
    container?.remove()
    disposeInstalledSessions()
})

it('labels the speckle thresholds with the current sensor in the summary and editor', async () => {
    let setSensor
    const RadarOptions = () => {
        const [sensor, update] = useState()
        setSensor = update
        return <Options sensor={sensor}/>
    }
    const initialState = {
        dimensions: {width: 1024, height: 768},
        process: {loadedRecipes: {[RECIPE]: {
            id: RECIPE,
            type: 'RADAR_MOSAIC',
            model: {...defaultModel, options: {...defaultModel.options, advanced: true}},
            ui: {initialized: true}
        }}}
    }
    const store = createStore((state = initialState, action) => action.reduce ? action.reduce(state) : state)
    installStore(store)
    container = document.body.appendChild(document.createElement('div'))
    root = createRoot(container)
    await act(async () => root.render(
        <TranslationProvider>
            <Provider store={store}>
                <PortalContainer/>
                <PortalContainer id='radar-options'/>
                <PortalContext id='radar-options'>
                    <EventShield>
                        <PanelRecipe id={RECIPE}>
                            <RadarOptions/>
                        </PanelRecipe>
                    </EventShield>
                </PortalContext>
            </Provider>
        </TranslationProvider>
    ))
    await openPanel(RECIPE, 'options')
    expect(container.textContent).toContain('VV threshold')
    expect(container.textContent).toContain('VH threshold')

    await act(async () => setSensor(ALOS_2))
    expect(container.textContent).toContain('HH threshold')
    expect(container.textContent).toContain('HV threshold')
    expect(container.textContent).not.toContain('VV threshold')
    expect(container.textContent).not.toContain('VH threshold')

    await openPanel(RECIPE, 'spatialSpeckleFilterOptions')
    const threshold = band => container.querySelector(`[data-label="${band} threshold"] input`)
    expect(threshold('HH')?.value).toBe('0')
    expect(threshold('HV')?.value).toBe('-5')

    await act(async () => setSensor(SENTINEL_1))
    expect(threshold('VV')?.value).toBe('0')
    expect(threshold('VH')?.value).toBe('-5')
})
