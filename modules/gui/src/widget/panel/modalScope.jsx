import PropTypes from 'prop-types'
import React, {useMemo} from 'react'

import {composeHoC} from '~/compose'
import {withContext} from '~/context'
import {withEnabled} from '~/enabled'
import {withTabDialogs} from '~/widget/tabs/tabContext'

import {withApplicationDialogs} from './applicationDialogs'

const Context = React.createContext()

// Who a modal panel belongs to, for everything rendered within: 'recipe' keeps it to the tab of its recipe - shown,
// covering and dismissed there alone (panel.jsx) - and 'application' over everything. Nested dialogs inherit it; a
// panel overrides it only with its own `scope`.
export const ModalScope = ({scope, dialogId, children}) => {
    const value = useMemo(() => ({scope, dialogId}), [scope, dialogId])
    return <Context.Provider value={value}>{children}</Context.Provider>
}

export const withModalScope = withContext(Context, 'modalScope')

// Native inertness does not reach a document shortcut or a popup in the global portal. Both follow the same
// owner: while the application has a dialog open, only its top one can interact; otherwise navigation stays enabled
// outside the tab, and within it only the top dialog can interact.
export const withModalInteraction = () => composeHoC(
    Component => function WithModalInteraction({applicationDialogs, ...props}) {
        const {enabled, modalScope, tabDialogs} = props
        const dialogId = modalScope?.dialogId
        const interactive = isTop(applicationDialogs?.open, dialogId)
            && (modalScope?.scope === 'application' || isTop(tabDialogs?.open, dialogId))
        return <Component {...props} interactionEnabled={enabled !== false && interactive}/>
    },
    withEnabled(),
    withModalScope(),
    withTabDialogs(),
    withApplicationDialogs()
)

const isTop = (open, dialogId) =>
    !open?.length || open.at(-1) === dialogId

ModalScope.propTypes = {
    children: PropTypes.any,
    dialogId: PropTypes.string,
    scope: PropTypes.oneOf(['recipe', 'application'])
}
