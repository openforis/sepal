import PropTypes from 'prop-types'
import React from 'react'

import api from '~/apiRegistry'
import {compose} from '~/compose'
import {connect} from '~/connect'
import format from '~/format'
import {msg} from '~/translate'
import {Icon} from '~/widget/icon'
import {Widget} from '~/widget/widget'

import styles from './budgetHistory.module.css'

// Exact amounts: rounded ones could make a small change look like none.
const LIMITS = [
    {name: 'instanceSpending', toText: amount => `$${amount}`},
    {name: 'storageSpending', toText: amount => `$${amount}`},
    {name: 'storageQuota', toText: amount => `${amount} GB`}
]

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
            <Widget label={msg('user.userAccount.budgetHistory.label')}>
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
        const {id, message, requested} = entry
        return (
            <div key={id} className={styles.entry}>
                {requested
                    ? <div className={styles.reason}>{message}</div>
                    : <div className={styles.note}>{msg('user.userAccount.budgetHistory.noRequest')}</div>}
                {this.renderLimits(entry)}
                <div className={styles.dates}>{this.renderDates(entry)}</div>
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
                    {LIMITS.map(limit => this.renderLimit(limit, entry))}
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
                {isRejected(name, {previous, requested, assigned})
                    ? <td className={styles.rejected}>{msg('user.userAccount.budgetHistory.rejected')}</td>
                    : <td>{amount(assigned)}</td>}
            </tr>
        )
    }

    renderDates({requested, closedBy, creationTime, updateTime}) {
        const handledOn = format.date(updateTime)
        return [
            requested ? msg('user.userAccount.budgetHistory.requestedOn', {date: format.date(creationTime)}) : null,
            closedBy
                ? msg('user.userAccount.budgetHistory.handledBy', {username: closedBy, date: handledOn})
                : msg('user.userAccount.budgetHistory.handledByUnknown', {date: handledOn})
        ].filter(Boolean).join(' · ')
    }
}

// The backend stores only the resulting limits, so a declined one is a requested change that was not made.
const isRejected = (name, {previous, requested, assigned}) =>
    !!requested && requested[name] !== previous[name] && assigned[name] === previous[name]

export const BudgetHistory = compose(
    _BudgetHistory,
    connect()
)

BudgetHistory.propTypes = {
    username: PropTypes.string.isRequired
}
