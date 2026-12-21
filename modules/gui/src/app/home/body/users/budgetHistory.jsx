import moment from 'moment'
import PropTypes from 'prop-types'
import React from 'react'

import api from '~/apiRegistry'
import {compose} from '~/compose'
import {connect} from '~/connect'
import {msg} from '~/translate'
import {Icon} from '~/widget/icon'
import {Widget} from '~/widget/widget'

import styles from './budgetHistory.module.css'
import {BUDGET_LIMITS} from './budgetLimits'
import {BudgetRequestMessage} from './budgetRequestMessage'

// A user's handled budget requests, and the changes made without one, newest first.
class _BudgetHistory extends React.Component {
    state = {history: null, failed: false}

    componentDidMount() {
        const {username, stream} = this.props
        stream('LOAD_BUDGET_HISTORY',
            api.user.getBudgetHistory$(username),
            history => this.setState({history}),
            () => this.setState({failed: true})
        )
    }

    render() {
        return (
            <Widget label={msg('user.userAccount.budgetHistory.label')} spacing='compact'>
                {this.renderContent()}
            </Widget>
        )
    }

    renderContent() {
        const {history, failed} = this.state
        if (failed) {
            return <div className={styles.note}>{msg('user.userAccount.budgetHistory.error')}</div>
        }
        if (!history) {
            return <Icon name='spinner'/>
        }
        if (!history.length) {
            return <div className={styles.note}>{msg('user.userAccount.budgetHistory.empty')}</div>
        }
        return history.map(entry => this.renderEntry(entry))
    }

    renderEntry(entry) {
        return (
            <div key={entry.id} className={styles.entry}>
                {entry.requested ? <BudgetRequestMessage message={entry.message}/> : null}
                {this.renderLimits(entry)}
                {this.renderSeparator(entry)}
            </div>
        )
    }

    renderLimits(entry) {
        return (
            <table className={styles.limits}>
                <thead>
                    <tr>
                        <th/>
                        <th>{msg('user.userAccount.budgetHistory.previous')}</th>
                        {entry.requested ? <th>{msg('user.userAccount.budgetHistory.requested')}</th> : null}
                        <th>{msg('user.userAccount.budgetHistory.assigned')}</th>
                    </tr>
                </thead>
                <tbody>
                    {BUDGET_LIMITS.map(limit => this.renderLimit(limit, entry))}
                </tbody>
            </table>
        )
    }

    renderLimit({name, toText}, {previous, requested, assigned}) {
        const amount = limits => limits[name] == null ? '—' : toText(limits[name])
        return (
            <tr key={name}>
                <td>{msg(`user.userDetails.form.monthlyBudget.${name}.label`)}</td>
                <td>{amount(previous)}</td>
                {requested ? <td>{amount(requested)}</td> : null}
                <td className={requested ? styles[outcome(previous[name], requested[name], assigned[name])] : null}>
                    {amount(assigned)}
                </td>
            </tr>
        )
    }

    renderSeparator({requested, closedBy, creationTime, updateTime}) {
        const time = toTimestamp(updateTime)
        return (
            <div className={styles.separator}>
                {requested
                    ? <div>{msg('user.userAccount.budgetHistory.requestedOn', {time: toTimestamp(creationTime)})}</div>
                    : null}
                <div className={styles.line}/>
                <div>
                    {closedBy
                        ? msg('user.userAccount.budgetHistory.updatedBy', {username: closedBy, time})
                        : msg('user.userAccount.budgetHistory.updatedOn', {time})}
                </div>
            </div>
        )
    }
}

const toTimestamp = time => moment(time).format('DD MMM YYYY, HH:mm')

// How much of the requested change was made, whichever its direction. None for a limit the request left alone.
const outcome = (previous, requested, assigned) => {
    if (assigned == null || requested === previous) {
        return null
    }
    const granted = (assigned - previous) / (requested - previous)
    return granted >= 1
        ? 'satisfied'
        : granted > 0 ? 'partlySatisfied' : 'refused'
}

export const BudgetHistory = compose(
    _BudgetHistory,
    connect()
)

BudgetHistory.propTypes = {
    username: PropTypes.string.isRequired
}
