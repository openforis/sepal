import React from 'react'
import {Subject} from 'rxjs'

import {hasBudget, hourlyInstanceSpending, isBudgetWarning} from '~/app/home/monitoring/budgetRules'
import {compose} from '~/compose'
import {connect} from '~/connect'
import format from '~/format'
import {select} from '~/store'
import {withSubscriptions} from '~/subscription'
import {msg} from '~/translate'
import {currentUser} from '~/user'
import {withActivatable} from '~/widget/activation/activatable'
import {Layout} from '~/widget/layout'
import {Message} from '~/widget/message'
import {Panel} from '~/widget/panel/panel'
import {Widget} from '~/widget/widget'

import {GlobalSessions} from './globalSessions'
import styles from './usage.module.css'
import {UsageMenuButton} from './usageMenu'
import {UsageStatistics} from './usageStatistics'
import {BudgetUpdateRequest} from './userBudgetUpdateRequest'
import {UserResources} from './userResources'
import {UserSessions} from './userSessions'

class _Usage extends React.Component {
    state = {
        requestBudgetUpdate: false
    }

    renderOverview() {
        const {activatable: {deactivate}} = this.props
        return (
            <Panel
                className={styles.panel}
                placement='modal'
                onBackdropClick={deactivate}>
                <Panel.Header
                    icon='user'
                    title={msg('user.report.title')}/>
                <Panel.Content>
                    <Layout>
                        {this.renderCostsCovered()}
                        {this.renderResources()}
                        {this.renderStatistics()}
                    </Layout>
                </Panel.Content>
                <Panel.Buttons>
                    <Panel.Buttons.Main>
                        <Panel.Buttons.Close
                            keybinding={['Enter', 'Escape']}
                            onClick={deactivate}
                        />
                    </Panel.Buttons.Main>
                    <Panel.Buttons.Extra>
                        <Panel.Buttons.Add
                            label={msg('user.report.updateQuota')}
                            icon='pencil-alt'
                            onClick={() => this.setState({requestBudgetUpdate: true})}
                        />
                    </Panel.Buttons.Extra>
                </Panel.Buttons>
            </Panel>
        )
    }

    renderCostsCovered() {
        return (
            <Message type='info' icon='comment' iconSize='2x'>
                <Layout type='vertical' spacing='tight'>
                    <div>{msg('user.report.costsCovered1')}</div>
                    <div>{msg('user.report.costsCovered2')}</div>
                </Layout>
            </Message>
        )
    }

    renderResources() {
        return (
            <Widget label={msg('user.report.resources.title')}>
                <UserResources/>
            </Widget>
        )
    }

    renderStatistics() {
        return (
            <UsageStatistics/>
        )
    }

    renderRequestBudgetUpdate() {
        return (
            <BudgetUpdateRequest onClose={() => this.setState({requestBudgetUpdate: false})}/>
        )
    }

    render() {
        const {requestBudgetUpdate} = this.state
        return requestBudgetUpdate
            ? this.renderRequestBudgetUpdate()
            : this.renderOverview()
    }
}

const policy = () => ({
    _: 'disallow'
})

const Usage = compose(
    _Usage,
    withActivatable({id: 'userReport', policy, alwaysAllow: true})
)

Usage.propTypes = {}

class _GlobalUsage extends React.Component {
    render() {
        const {activatable: {deactivate}} = this.props
        return (
            <Panel
                className={styles.panel}
                placement='modal'
                onBackdropClick={deactivate}>
                <Panel.Header
                    icon='users'
                    title={msg('user.report.globalUsage')}/>
                <Panel.Content>
                    <UsageStatistics global/>
                </Panel.Content>
                <Panel.Buttons>
                    <Panel.Buttons.Main>
                        <Panel.Buttons.Close
                            keybinding={['Enter', 'Escape']}
                            onClick={deactivate}
                        />
                    </Panel.Buttons.Main>
                </Panel.Buttons>
            </Panel>
        )
    }
}

const GlobalUsage = compose(
    _GlobalUsage,
    withActivatable({id: 'globalUsage', policy, alwaysAllow: true})
)

const hint$ = new Subject()

class _UsageButton extends React.Component {
    state = {
        hint: false
    }

    render() {
        return (
            <React.Fragment>
                <Usage/>
                <UserSessions/>
                {currentUser()?.admin ? this.renderAdminPanels() : null}
                {this.renderButton()}
            </React.Fragment>
        )
    }

    renderAdminPanels() {
        return (
            <React.Fragment>
                <GlobalUsage/>
                <GlobalSessions/>
            </React.Fragment>
        )
    }

    renderButton() {
        const {userReport: {spending, sessions}, budgetExceeded} = this.props
        const {hint} = this.state
        const hourlySpending = hourlyInstanceSpending(sessions)
        const budgeted = hasBudget(spending)
        const label = budgeted && budgetExceeded
            ? msg('home.sections.user.report.budgetExceeded')
            : format.unitsPerHour(hourlySpending)
        const className = budgeted
            ? budgetExceeded
                ? styles.budgetExceeded
                : isBudgetWarning(spending, hourlySpending)
                    ? styles.budgetWarning
                    : null
            : null
        return (
            <UsageMenuButton
                className={className}
                budgetExceeded={budgetExceeded}
                label={label}
                hint={hint}
            />
        )
    }

    initializeHints() {
        const {addSubscription} = this.props
        addSubscription(
            hint$.subscribe(hint => this.setState({hint}))
        )
    }

    componentDidMount() {
        this.initializeHints()
    }
}

export const UsageButton = compose(
    _UsageButton,
    connect(state => ({
        userReport: (state.user && state.user.currentUserReport) || {},
        budgetExceeded: select('user.budgetExceeded'),
    })),
    withSubscriptions()
)

export const usageHint = visible =>
    hint$.next(visible)
