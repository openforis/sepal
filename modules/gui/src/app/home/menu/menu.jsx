import PropTypes from 'prop-types'
import React from 'react'
import {useLocation} from 'react-router'
import {filter} from 'rxjs'

import api from '~/apiRegistry'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {getLogger} from '~/log'
import {isPathInLocation} from '~/route'
import {withSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {currentUser} from '~/user'
import {Button} from '~/widget/button'

import styles from './menu.module.css'
import {isFloating, MenuMode} from './menuMode'

const log = getLogger('menu')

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
                        {user.admin ? <UsersLink/> : null}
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

// Administrators see how many budget requests wait for an answer.
class _UsersLink extends React.Component {
    state = {pendingBudgetRequests: 0}

    componentDidMount() {
        const {addSubscription} = this.props
        addSubscription(
            api.budget.ws().downstream$.pipe(
                filter(({data}) => data?.pendingBudgetRequests !== undefined)
            ).subscribe({
                next: ({data: {pendingBudgetRequests}}) => this.setState({pendingBudgetRequests}),
                error: error => log.error('budget downstream$ error', error)
            })
        )
    }

    render() {
        const {pendingBudgetRequests} = this.state
        return (
            <SectionLink
                name='users'
                path='/-/users'
                icon='users'
                badge={pendingBudgetRequests}
                badgeTooltip={msg('home.sections.pendingBudgetRequests', {count: pendingBudgetRequests})}
            />
        )
    }
}

const UsersLink = compose(
    _UsersLink,
    withSubscriptions()
)

const MAX_BADGE = 99

// badge: a count of what needs attention in the section, shown unless it is zero.
const SectionLink = ({path, name, icon, badge, badgeTooltip}) => {
    const location = useLocation()
    const active = isPathInLocation(path, location.pathname)
    const activeClass = active ? styles.active : null
    const tooltip = msg(`home.sections.${name}`)

    return (
        <div className={styles.link}>
            <Button
                className={[styles[name], activeClass].join(' ')}
                icon={icon}
                route={path}
                tooltip={badge ? `${tooltip} - ${badgeTooltip}` : tooltip}
                tooltipPlacement='right'
            />
            {badge ? <div className={styles.badge}>{badge > MAX_BADGE ? `${MAX_BADGE}+` : badge}</div> : null}
        </div>
    )
}
