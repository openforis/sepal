import moment from 'moment'
import PropTypes from 'prop-types'
import React from 'react'

import api from '~/apiRegistry'
import {compose} from '~/compose'
import {connect} from '~/connect'
import format from '~/format'
import {msg} from '~/translate'
import {BlurDetector} from '~/widget/blurDetector'
import {Icon} from '~/widget/icon'
import {Keybinding} from '~/widget/keybinding'
import {Scrollable} from '~/widget/scrollable'
import {Tooltip} from '~/widget/tooltip'
import {Widget} from '~/widget/widget'

import {USAGE_COLORS} from './usageColors'
import {UsageMeter} from './usageMeter'
import styles from './usageStatistics.module.css'

const COST_PREFIX = '$ '
const METER_EXAMPLE = {avg: 40, max: 90}
// How long the pointer may be outside an open breakdown before it closes: long enough to cross the gap
// between a month's row and its tooltip.
const POINTER_GRACE_MS = 250

// Resource usage month by month, newest first: every user's summed (admin, global), the given
// user's (admin), or the current user's own when no username is given. Months are UTC calendar months, the ones the budget limits run on;
// clicking one shows its usage per instance type in a tooltip, until the pointer leaves it. Types go by their
// tag ("t1"), as everywhere else a user picks one; a type without a tag by its name. Where the types list
// their top users (global), clicking a type lists them under it.
class _UsageStatistics extends React.Component {
    // popups: each month's tooltip, once shown. Clicking the open month's tooltip, its edges included, or its
    // row must not count as a click outside the breakdown: the row toggles it.
    state = {usage: null, failed: false, openMonth: null, popups: {}, expanded: []}

    openRow = null

    constructor(props) {
        super(props)
        this.close = this.close.bind(this)
    }

    componentDidMount() {
        const {global, username, stream} = this.props
        stream('LOAD_USER_USAGE',
            global
                ? api.sessions.globalUsage$()
                : username
                    ? api.sessions.userUsage$(username)
                    : api.sessions.usage$(),
            usage => this.setState({usage}),
            () => this.setState({failed: true})
        )
    }

    render() {
        const {framed} = this.props
        return (
            <Widget
                label={msg('user.userDetails.form.usage.label')}
                tooltip={this.renderMeterExample()}
                framed={framed}>
                {this.renderContent()}
            </Widget>
        )
    }

    renderMeterExample() {
        return (
            <div className={styles.meterExample}>
                <div>{msg('user.userDetails.form.usage.meterExample')}</div>
                <div className={styles.meterExampleValues}>
                    {msg('user.userDetails.form.usage.meterExampleValues', METER_EXAMPLE)}
                    {this.renderMeter('cpu', METER_EXAMPLE)}
                </div>
            </div>
        )
    }

    renderContent() {
        const {usage, failed} = this.state
        if (failed) {
            return <div className={styles.message}>{msg('user.userDetails.form.usage.error')}</div>
        }
        if (!usage) {
            return <Icon name='spinner'/>
        }
        if (!usage.months.length) {
            return <div className={styles.message}>{msg('user.userDetails.form.usage.noData')}</div>
        }
        return this.renderMonths(usage.months)
    }

    renderMonths(months) {
        return (
            <Scrollable direction='x' containerClassName={styles.months}>
                <table className={styles.table}>
                    {this.renderHeader(msg('user.userDetails.form.usage.month'))}
                    <tbody>
                        {months.map(month => this.renderMonth(month))}
                    </tbody>
                </table>
            </Scrollable>
        )
    }

    renderMonth({month, overall, byInstanceType}) {
        const open = month === this.state.openMonth
        return (
            <Tooltip
                key={month}
                msg={this.renderMonthBreakdown(byInstanceType)}
                placement='bottom'
                allowFullWidth
                visible={open}
                onPopupAlign={popup => this.setPopup(month, popup)}>
                {this.renderRow(moment.utc(month, 'YYYY-MM').format('MMM YYYY'), overall, {
                    className: [styles.month, open ? styles.open : null].join(' '),
                    onClick: e => this.toggleMonth(month, e.currentTarget)
                })}
            </Tooltip>
        )
    }

    renderMonthBreakdown(byInstanceType) {
        const {openMonth, popups} = this.state
        // Without a box of its own, the detector leaves a table wider than the tooltip to scroll as the tooltip's
        // content, its padding included on both sides.
        return (
            <BlurDetector
                exclude={[this.openRow, popups[openMonth]]}
                autoBlurTimeout={POINTER_GRACE_MS}
                onBlur={this.close}
                style={{display: 'contents'}}>
                <Keybinding keymap={{Escape: this.close}}>
                    <table className={styles.table}>
                        {this.renderHeader(msg('user.userDetails.form.usage.instanceType'))}
                        <tbody>
                            {byInstanceType.map(row => this.renderInstanceType(row))}
                        </tbody>
                    </table>
                </Keybinding>
            </BlurDetector>
        )
    }

    // A type that lists top users expands to a row per user under it.
    renderInstanceType(row) {
        const label = row.tag ?? row.name
        if (!row.topUsers?.length) {
            return this.renderRow(label, row)
        }
        const expanded = this.state.expanded.includes(label)
        return [
            this.renderRow(label, row, {
                className: [styles.expandable, expanded ? styles.expanded : null].join(' '),
                onClick: () => this.toggleExpanded(label)
            }),
            ...(expanded
                ? row.topUsers.map(user => this.renderRow(user.username, user, {key: `${label}/${user.username}`, className: styles.user}))
                : [])
        ]
    }

    renderHeader(label) {
        return (
            <thead>
                <tr>
                    <th>{label}</th>
                    <th>{msg('user.userDetails.form.usage.hours')}</th>
                    <th>{msg('user.userDetails.form.usage.cost')}</th>
                    <th className={styles.metric}>{msg('user.userSession.usage.cpu')}</th>
                    <th className={styles.metric}>{msg('user.userSession.usage.ram')}</th>
                    <th className={styles.metric}>{msg('user.userSession.usage.gpu')}</th>
                    <th>{msg('user.userDetails.form.usage.network')}</th>
                </tr>
            </thead>
        )
    }

    renderRow(label, {hours, cost, cpu, ram, gpu, netBytesPerS}, {key = label, ...rowProps} = {}) {
        return (
            <tr key={key} {...rowProps}>
                <td>{label}</td>
                <td>{hours}</td>
                <td>{cost != null ? format.dollars(cost, {prefix: COST_PREFIX}) : '—'}</td>
                <td>{this.renderMeter('cpu', cpu)}</td>
                <td>{this.renderMeter('ram', ram)}</td>
                <td>{this.renderMeter('gpu', gpu)}</td>
                <td>{netBytesPerS !== null ? `${format.fileSize(netBytesPerS)}/s` : '—'}</td>
            </tr>
        )
    }

    toggleMonth(month, row) {
        const open = month !== this.state.openMonth
        this.openRow = open ? row : null
        this.setState({openMonth: open ? month : null, expanded: []})
    }

    toggleExpanded(label) {
        this.setState(({expanded}) => ({
            expanded: expanded.includes(label) ? expanded.filter(other => other !== label) : [...expanded, label]
        }))
    }

    setPopup(month, popup) {
        if (popup !== this.state.popups[month]) {
            this.setState(({popups}) => ({popups: {...popups, [month]: popup}}))
        }
    }

    close() {
        this.openRow = null
        this.setState({openMonth: null, expanded: []})
    }

    // Average and maximum on one line. A metric that was not measured leaves the bare line.
    renderMeter(key, metric) {
        const label = metric
            ? msg('user.userDetails.form.usage.avgMaxValue', {avg: Math.round(metric.avg), max: Math.round(metric.max)})
            : msg('user.userDetails.form.usage.notAvailable')
        return <UsageMeter value={metric?.avg} tick={metric?.max} color={USAGE_COLORS[key]} label={label}/>
    }
}

export const UsageStatistics = compose(
    _UsageStatistics,
    connect()
)

UsageStatistics.propTypes = {
    framed: PropTypes.any,
    global: PropTypes.any,
    username: PropTypes.string
}
