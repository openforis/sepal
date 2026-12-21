import _ from 'lodash'
import PropTypes from 'prop-types'
import React from 'react'

import {UsageStatistics} from '~/app/home/user/usageStatistics'
import {compose} from '~/compose'
import {msg} from '~/translate'
import {currentUser, requestPasswordReset$} from '~/user'
import {Button} from '~/widget/button'
import {Form} from '~/widget/form'
import {withForm} from '~/widget/form/form'
import {Layout} from '~/widget/layout'
import {ModalConfirmationButton} from '~/widget/modalConfirmationButton'
import {Notifications} from '~/widget/notifications'
import {Panel} from '~/widget/panel/panel'
import {Tag} from '~/widget/tag'

import {BudgetHistory} from './budgetHistory'
import {BUDGET_LIMITS} from './budgetLimits'
import {BudgetRequestMessage} from './budgetRequestMessage'
import styles from './userAccount.module.css'
import {UserActivity} from './userActivity'
import {UserStatus} from './userStatus'

// A limit left empty stays as it is, so only one without a current value is required.
const limitField = name => new Form.Field()
    .skip((limit, {budget}) => limit === '' && budget[name] != null)
    .notBlank(`user.userDetails.form.monthlyBudget.${name}.atLeast1`)
    .int(`user.userDetails.form.monthlyBudget.${name}.atLeast1`)
    .min(0, `user.userDetails.form.monthlyBudget.${name}.atLeast1`)

const fields = {
    instanceSpending: limitField('instanceSpending'),
    storageSpending: limitField('storageSpending'),
    storageQuota: limitField('storageQuota'),
    userRequestInstanceSpendingState: new Form.Field().notNil(),
    userRequestStorageSpendingState: new Form.Field().notNil(),
    userRequestStorageQuotaState: new Form.Field().notNil()
}

// The field holding whether each requested limit was accepted.
const DECISION_FIELDS = {
    instanceSpending: 'userRequestInstanceSpendingState',
    storageSpending: 'userRequestStorageSpendingState',
    storageQuota: 'userRequestStorageQuotaState'
}

const mapStateToProps = (state, ownProps) => {
    const {userDetails: {quota: {budget = {}, budgetUpdateRequest}}} = ownProps
    const {instanceSpending, storageSpending, storageQuota} = budget
    const userRequestInstanceSpendingState = budgetUpdateRequest ? null : false
    const userRequestStorageSpendingState = budgetUpdateRequest ? null : false
    const userRequestStorageQuotaState = budgetUpdateRequest ? null : false
    return {
        values: {
            budget, instanceSpending, storageSpending, storageQuota,
            userRequestInstanceSpendingState, userRequestStorageSpendingState, userRequestStorageQuotaState
        }
    }
}

// The account panel: the user's details read-only, and the budget module's side of the user — limits
// and any pending budget update request — editable. Applying saves the budget alone; the details are
// edited in their own form, opened from the footer.
class _UserAccount extends React.Component {
    // Returns the save observable: the panel waits for the backend, spinning its Apply button, and
    // closes on completion. On failure it stays open with the edits, for another try.
    save({instanceSpending, storageSpending, storageQuota}) {
        const {userDetails: {username}, onSave} = this.props
        return onSave({
            username,
            instanceSpending: this.orCurrent('instanceSpending', instanceSpending),
            storageSpending: this.orCurrent('storageSpending', storageSpending),
            storageQuota: this.orCurrent('storageQuota', storageQuota)
        })
    }

    orCurrent(name, limit) {
        const {userDetails: {quota: {budget = {}}}} = this.props
        return limit === '' ? budget[name] : limit
    }

    cancel() {
        const {onCancel} = this.props
        onCancel()
    }

    isLocked() {
        const {locked} = this.props
        return !!locked
    }

    render() {
        const {form} = this.props
        const locked = this.isLocked()
        return (
            <Form.Panel
                className={styles.panel}
                placement='modal'
                form={form}
                locked={locked}
                statePath='userAccount'
                onApply={budget => this.save(budget)}
                onClose={() => this.cancel()}>
                <Panel.Header
                    icon='user'
                    title={msg('user.userAccount.title')}
                    label={this.renderHeaderPills()}
                />
                <Panel.Content>
                    <Layout>
                        {this.renderSummary()}
                        {this.renderUsage()}
                        {this.renderLimits()}
                        {this.renderBudgetHistory()}
                    </Layout>
                </Panel.Content>
                <Form.PanelButtons>
                    {this.renderEditDetailsButton()}
                    {this.renderLockUnlockButton()}
                    {this.renderResetPasswordButton()}
                </Form.PanelButtons>
            </Form.Panel>
        )
    }

    // Edits and decisions made on limits or a request that have since changed no longer apply: saving them
    // would close a request the admin has not seen.
    componentDidUpdate({userDetails: {quota: prevQuota}}) {
        const {userDetails: {quota}, form, values} = this.props
        if (!_.isEqual(limitsAndRequest(prevQuota), limitsAndRequest(quota))) {
            form.setInitialValues(values)
        }
    }

    renderHeaderPills() {
        return (
            <Layout type='horizontal-nowrap' spacing='compact'>
                <Tag look='default' size='small'>{this.renderStatus()}</Tag>
                <Tag look='default' size='small'>{this.renderActivity()}</Tag>
                {this.renderRole()}
            </Layout>
        )
    }

    renderRole() {
        const {userDetails: {admin}} = this.props
        return (
            <Tag
                look='highlight'
                size='small'
                label={msg(`user.role.${admin ? 'admin' : 'user'}`)}
            />
        )
    }

    renderSummary() {
        const {userDetails: {username, name, email, organization, intendedUse}} = this.props
        return (
            <Layout type='vertical' spacing='compact' framed>
                <div className={styles.summary}>
                    <div className={styles.name}>
                        {name}
                        <span className={styles.username}>{username}</span>
                    </div>
                    <div className={styles.contact}>
                        {[email, organization].filter(Boolean).join(' · ')}
                    </div>
                    {intendedUse ? <div className={styles.intendedUse} title={intendedUse}>{intendedUse}</div> : null}
                </div>
            </Layout>
        )
    }

    renderUsage() {
        const {userDetails: {username}} = this.props
        return (
            <UsageStatistics username={username}/>
        )
    }

    renderBudgetHistory() {
        const {userDetails: {username}} = this.props
        return (
            <BudgetHistory username={username}/>
        )
    }

    // With a budget update request pending, the amounts to assign start from the current ones, and are set by
    // accepting, declining or typing.
    renderLimits() {
        const {userDetails: {quota: {budgetUpdateRequest}}, inputs: {instanceSpending, storageSpending, storageQuota}} = this.props
        return (
            <Form.FieldSet
                className={styles.monthlyLimits}
                layout='vertical'
                spacing='compact'
                label={msg('user.userDetails.form.monthlyLimits.label')}
                labelButtons={budgetUpdateRequest ? [this.renderRequestBadge()] : null}
                tooltip={msg('user.userDetails.form.monthlyLimits.tooltip')}
                tooltipPlacement='topLeft'
                errorMessage={[instanceSpending, storageSpending, storageQuota]}>
                {budgetUpdateRequest ? <BudgetRequestMessage message={budgetUpdateRequest.message}/> : null}
                <div className={styles.columns}>
                    {BUDGET_LIMITS.map(limit => budgetUpdateRequest
                        ? this.renderRequestedLimit(limit)
                        : this.renderLimit(limit)
                    )}
                </div>
            </Form.FieldSet>
        )
    }

    renderRequestBadge() {
        return (
            <Tag
                key='request'
                size='small'
                color='var(--info-color)'
                label={msg('user.userDetails.form.budgetUpdateRequest.label')}
            />
        )
    }

    renderLimit({name, unit}, onChange) {
        const {userDetails: {quota: {budget = {}}}, inputs} = this.props
        return (
            <Form.Input
                key={name}
                label={msg(`user.userDetails.form.monthlyBudget.${name}.label`)}
                type='number'
                input={inputs[name]}
                disabled={this.isLocked()}
                placeholder={budget[name]}
                spellCheck={false}
                prefix={unit}
                errorMessage={false}
                autoFocus={name === BUDGET_LIMITS[0].name}
                onChange={onChange}
            />
        )
    }

    renderRequestedLimit(limit) {
        const {userDetails: {quota: {budgetUpdateRequest}}, inputs} = this.props
        const {name} = limit
        const decision = inputs[DECISION_FIELDS[name]]
        const requested = budgetUpdateRequest[name]
        return (
            <Layout key={name} type='vertical' spacing='tight'>
                {this.renderLimit(limit, amount => decision.set(this.orCurrent(name, amount) >= requested))}
                <dl className={styles.requested}>
                    <dt>{msg('user.userAccount.budgetRequest.requested')}</dt>
                    <dd>{requested}</dd>
                </dl>
                {this.renderAcceptDeclineButtons(decision, inputs[name], requested)}
            </Layout>
        )
    }

    renderAcceptDeclineButtons(input, valueInput, userRequestValue) {
        const options = [{
            look: 'add',
            icon: 'check',
            value: true
        }, {
            look: 'cancel',
            icon: 'times',
            value: false
        }]
        return (
            <Form.Buttons
                alignment='distribute'
                options={options}
                input={input}
                disabled={this.isLocked()}
                onChange={value => value
                    ? valueInput.set(userRequestValue)
                    : valueInput.resetValue()
                }
            />
        )
    }

    // Opening the details replaces this panel, so it is only offered while there are no budget edits
    // to lose.
    renderEditDetailsButton() {
        const {form, onEditDetails} = this.props
        return (
            <Button
                label={msg('user.userAccount.editDetails.label')}
                icon='pen-to-square'
                tooltip={msg('user.userAccount.editDetails.tooltip')}
                disabled={this.isLocked() || form.isDirty()}
                onClick={onEditDetails}
            />
        )
    }

    renderResetPasswordButton() {
        const {userDetails: {status, email}, form} = this.props
        return (
            <ModalConfirmationButton
                label={msg('user.userDetails.resetPassword.label')}
                icon='key'
                tooltip={msg('user.userDetails.resetPassword.tooltip')}
                message={msg('user.userDetails.resetPassword.message')}
                disabled={this.isLocked() || UserStatus.isLocked(status) || form.isDirty()}
                onConfirm={() => this.requestPasswordReset(email)}
            />
        )
    }

    renderLockUnlockButton() {
        const {userDetails: {status}} = this.props
        return UserStatus.isLocked(status)
            ? this.renderUnlockButton()
            : this.renderLockButton()
    }

    // Locking ends every session of the account, so the current user must not be able to lock
    // (and thereby be unable to unlock) their own.
    isCurrentUser() {
        const {userDetails: {username}} = this.props
        return username === currentUser()?.username
    }

    renderLockButton() {
        const {form} = this.props
        return (
            <ModalConfirmationButton
                label={msg('user.userDetails.lock.label')}
                icon='lock'
                tooltip={msg('user.userDetails.lock.tooltip')}
                message={msg('user.userDetails.lock.message')}
                disabled={this.isLocked() || this.isCurrentUser() || form.isDirty()}
                onConfirm={() => this.lock()}
            />
        )
    }

    renderUnlockButton() {
        const {form} = this.props
        return (
            <ModalConfirmationButton
                label={msg('user.userDetails.unlock.label')}
                icon='lock-open'
                tooltip={msg('user.userDetails.unlock.tooltip')}
                message={msg('user.userDetails.unlock.message')}
                disabled={this.isLocked() || this.isCurrentUser() || form.isDirty()}
                onConfirm={() => this.unlock()}
            />
        )
    }

    renderStatus() {
        const {userDetails: {status, googleUser}} = this.props
        return (
            <UserStatus status={status} googleUser={googleUser} showLabel={true}/>
        )
    }

    renderActivity() {
        const {userDetails} = this.props
        return (
            <UserActivity user={userDetails}/>
        )
    }

    requestPasswordReset(email) {
        this.props.stream('REQUEST_PASSWORD_RESET',
            requestPasswordReset$({email, optional: false}),
            () => Notifications.success({message: msg('landing.forgot-password.success', {email})})
        )
    }

    lock() {
        const {userDetails: {username}, onLock} = this.props
        onLock(username)
    }

    unlock() {
        const {userDetails: {username}, onUnlock} = this.props
        onUnlock(username)
    }
}

const limitsAndRequest = ({budget, budgetUpdateRequest}) =>
    [budget, budgetUpdateRequest ?? null]

export const UserAccount = compose(
    _UserAccount,
    withForm({fields, mapStateToProps})
)

UserAccount.propTypes = {
    userDetails: PropTypes.object.isRequired,
    onCancel: PropTypes.func.isRequired,
    onEditDetails: PropTypes.func.isRequired,
    onLock: PropTypes.func.isRequired,
    onSave: PropTypes.func.isRequired,
    onUnlock: PropTypes.func.isRequired,
    locked: PropTypes.any
}
