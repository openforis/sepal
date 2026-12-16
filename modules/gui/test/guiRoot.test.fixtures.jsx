import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider} from 'react-redux'
import {legacy_createStore as createStore} from 'redux'

import {initStore} from '~/store'
import {EventShield} from '~/widget/eventShield'
import {ApplicationDialogs} from '~/widget/panel/applicationDialogs'
import {PortalContainer} from '~/widget/portal'

export const guiRoot = (initial, install = initStore) => {
    const store = createStore(
        (state, action) => action.reduce ? action.reduce(state) : state,
        {dimensions: {width: 1024, height: 768}, ...initial}
    )
    const restoreStore = install(store)
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    return {
        container,
        store,
        render: children => act(() => root.render(
            <Provider store={store}>
                <EventShield>
                    <ApplicationDialogs>
                        <PortalContainer/>
                        {children}
                    </ApplicationDialogs>
                </EventShield>
            </Provider>
        )),
        dispose: () => {
            try {
                act(() => root.unmount())
            } finally {
                container.remove()
                restoreStore()
            }
        }
    }
}
