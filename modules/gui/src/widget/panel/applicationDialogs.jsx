import PropTypes from 'prop-types'
import React, {useCallback, useMemo, useState} from 'react'

import {withContext} from '~/context'

const Context = React.createContext()

const NO_DIALOGS = []

// The application's modal dialogs (panel.jsx): those open, in the order they opened, and how one says it is open.
// Each covers the whole application, so only the top one interacts (modalScope.jsx). What renders outside this
// provider, such as the notifications above every dialog, is not covered.
export const ApplicationDialogs = ({children}) => {
    const [open, setOpenDialogs] = useState(NO_DIALOGS)
    const setOpen = useCallback((dialogId, isOpen) => setOpenDialogs(open => {
        const others = open.filter(id => id !== dialogId)
        return isOpen ? [...others, dialogId] : others
    }), [])
    const value = useMemo(() => ({open, setOpen}), [open, setOpen])
    return <Context.Provider value={value}>{children}</Context.Provider>
}

export const withApplicationDialogs = withContext(Context, 'applicationDialogs')

ApplicationDialogs.propTypes = {
    children: PropTypes.any
}
