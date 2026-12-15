import PropTypes from 'prop-types'
import React from 'react'
import {useLocation} from 'react-router'

import {compose} from '~/compose'
import {connect} from '~/connect'
import {isPathInLocation} from '~/route'
import {msg} from '~/translate'
import {currentUser} from '~/user'
import {Button} from '~/widget/button'

import styles from './menu.module.css'
import {isFloating, MenuMode} from './menuMode'

const mapStateToProps = (state = {}) => ({
    floating: isFloating(),
    hasActiveTasks: !!(state.tasks && state.tasks.find(task => ['PENDING', 'ACTIVE'].includes(task.status))),
    user: currentUser()
})

class _Menu extends React.Component {
    render() {
        const {className, floating, user, hasActiveTasks} = this.props
        return (
            <div className={className}>
                <div className={[styles.menu, floating && styles.floating].join(' ')}>
                    <div className={styles.section}>
                        <SectionLink name='process' path='/' icon='globe'/>
                        <SectionLink name='browse' path='/-/browse' icon='folder-open'/>
                        <SectionLink name='terminal' path='/-/terminal' icon='terminal'/>
                        <SectionLink name='app-launch-pad' path='/-/app-launch-pad' icon='wrench'/>
                    </div>
                    <div className={styles.section}>
                        <SectionLink name='tasks' path='/-/tasks' icon={hasActiveTasks ? 'spinner' : 'tasks'}/>
                        {user.admin ? <SectionLink name='users' path='/-/users' icon='users'/> : null}
                        <Link name='help' icon='question-circle' href='https://docs.sepal.io/'/>
                        <MenuMode className={styles.mode}/>
                    </div>
                </div>
            </div>
        )
    }
}

export const Menu = compose(
    _Menu,
    connect(mapStateToProps)
)

Menu.propTypes = {
    className: PropTypes.string
}

const Link = ({name, icon, href}) =>
    <Button
        className={styles[name]}
        icon={icon}
        tooltip={msg(`home.sections.${name}`)}
        tooltipPlacement='right'
        linkUrl={href}
        linkTarget='_blank'
    />

const SectionLink = ({path, name, icon}) => {
    const location = useLocation()
    const active = isPathInLocation(path, location.pathname)
    const activeClass = active ? styles.active : null

    return (
        <Button
            className={[styles[name], activeClass].join(' ')}
            icon={icon}
            route={path}
            tooltip={msg(`home.sections.${name}`)}
            tooltipPlacement='right'
        />
    )
}
