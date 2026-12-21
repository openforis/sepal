import crypto from 'node:crypto'

import {storedUsername} from '#sepal/username'

import {firstOfYearMonth, monthOfYear as monthOf, plusOneMonth, year as yearOf} from './dateTime.js'
import {
    budget as budgetDto,
    budgetHistoryEntry as budgetHistoryEntryDto,
    budgetUpdateRequest as budgetUpdateRequestDto,
    instanceUse as instanceUseDto,
    storageUse as storageUseDto,
    userSpendingReport as userSpendingReportDto,
} from './dto.js'
import {STORAGE_COST_PER_GB_MONTH} from './pricing.js'

export class BudgetRepository {
    #db
    #clock

    constructor(db, clock) {
        this.#db = db
        this.#clock = clock
    }

    // Only the rows overlapping [firstOfMonth, endOfMonth) can be charged for that month —
    // instanceSpendingCalculator clamps every use to those bounds anyway, so anything outside
    // contributes 0 hours. `open_session_use` is only ever pruned per removed user, so without
    // this predicate the query would grow with every session the user has ever had.
    // An open row (to_time NULL) always qualifies: its end is resolved to `now` below.
    userInstanceUses(username, year, month) {
        return this.#db.withConnection(async connection => {
            const firstOfMonth = firstOfYearMonth(year, month)
            const endOfMonth = plusOneMonth(firstOfMonth)
            const {rows} = await connection.query(
                `SELECT instance_type, from_time, to_time
                    FROM open_session_use
                    WHERE username = $1
                        AND from_time <= $2
                        AND (to_time IS NULL OR to_time >= $3)`,
                [username, endOfMonth, firstOfMonth]
            )
            const now = this.#clock()
            return rows.map(row => instanceUseDto({
                instanceType: row.instance_type,
                from: new Date(row.from_time),
                to: row.to_time ? new Date(row.to_time) : now,
            }))
        })
    }

    userStorageUse(username, year, month) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT gb_hours, storage_used, update_time
                    FROM user_monthly_storage
                    WHERE username = $1 AND year = $2 AND month = $3`,
                [username, year, month]
            )
            return this.#toStorageUse(rows[0])
        })
    }

    lastUserStorageUse(username) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT gb_hours, storage_used, update_time
                    FROM user_monthly_storage
                    WHERE username = $1
                    ORDER BY year DESC, month DESC
                    LIMIT 1`,
                [username]
            )
            return this.#toStorageUse(rows[0])
        })
    }

    updateUserStorageUse(username, storageUse) {
        return this.#db.withConnection(async connection => {
            const updateTime = storageUse.updateTime
            const year = yearOf(updateTime)
            const month = monthOf(updateTime)
            const params = [storageUse.gbHours, storageUse.gb, updateTime, storedUsername(username), year, month]
            const result = await connection.query(
                `UPDATE user_monthly_storage
                    SET gb_hours = $1, storage_used = $2, update_time = $3
                    WHERE username = $4 AND year = $5 AND month = $6`,
                params
            )
            if (!result.rowCount) {
                await connection.query(
                    `INSERT INTO user_monthly_storage(gb_hours, storage_used, update_time, username, year, month)
                        VALUES($1, $2, $3, $4, $5, $6)`,
                    params
                )
            }
        })
    }

    userBudget(username) {
        return this.#db.withConnection(connection => this.#userBudget(connection, username))
    }

    updateDefaultBudget(budget) {
        return this.#db.withConnection(async connection => {
            const params = [budget.instanceSpending, budget.storageSpending, budget.storageQuota]
            const result = await connection.query(
                `UPDATE default_user_budget
                    SET monthly_instance = $1, monthly_storage = $2, storage_quota = $3`,
                params
            )
            if (!result.rowCount) {
                await connection.query(
                    `INSERT INTO default_user_budget(monthly_instance, monthly_storage, storage_quota)
                        VALUES($1, $2, $3)`,
                    params
                )
            }
        })
    }

    // One transaction, so a budget is never changed without its history entry when recording fails.
    updateBudget(username, budget, closedBy) {
        return this.#withUserLock(username, async connection => {
            const previousBudget = await this.#userBudget(connection, username)
            const params = [budget.instanceSpending, budget.storageSpending, budget.storageQuota, storedUsername(username)]
            const result = await connection.query(
                `UPDATE user_budget
                    SET monthly_instance = $1, monthly_storage = $2, storage_quota = $3
                    WHERE username = $4`,
                params
            )
            if (!result.rowCount) {
                await connection.query(
                    `INSERT INTO user_budget(monthly_instance, monthly_storage, storage_quota, username)
                        VALUES($1, $2, $3, $4)`,
                    params
                )
            }
            const closed = await this.#closeBudgetUpdateRequest(connection, username, budget, closedBy)
            if (!closed && !isSameBudget(previousBudget, budget)) {
                await this.#insertChangeWithoutRequest(connection, {username, previousBudget, budget, closedBy})
            }
        })
    }

    saveSpendingReport(report) {
        return this.#db.withConnection(async connection => {
            await connection.query('DELETE FROM user_spending')
            const entries = Object.values(report)
            for (const entry of entries) {
                await connection.query(
                    `INSERT INTO user_spending
                        (username, instance_spending, storage_spending, storage_usage)
                        VALUES ($1, $2, $3, $4)`,
                    [entry.username, entry.instanceSpending, entry.storageSpending, entry.storageUsage]
                )
            }
        })
    }

    updateSpendingReport(username, report) {
        return this.#db.withConnection(async connection => {
            await connection.query(
                `UPDATE user_spending
                    SET instance_spending = $1, storage_spending = $2, storage_usage = $3
                    WHERE username = $4`,
                [report.instanceSpending, report.storageSpending, report.storageUsage, username]
            )
        })
    }

    requestBudgetUpdate(username, message, requestedBudget) {
        return this.#withUserLock(username, async connection => {
            const result = await connection.query(
                `UPDATE budget_update_request
                    SET requested_monthly_instance = $1, requested_monthly_storage = $2, requested_storage_quota = $3, message = $4, update_time = $5
                    WHERE username = $6 and state = 'PENDING'`,
                [
                    requestedBudget.instanceSpending, requestedBudget.storageSpending, requestedBudget.storageQuota,
                    message, this.#clock(), username,
                ]
            )
            if (!result.rowCount) {
                const initialBudget = await this.#userBudget(connection, username)
                await connection.query(
                    `INSERT INTO budget_update_request(id, initial_monthly_instance, initial_monthly_storage, initial_storage_quota, requested_monthly_instance, requested_monthly_storage, requested_storage_quota, message, creation_time, update_time, state, username)
                        VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
                    [
                        crypto.randomUUID(), initialBudget.instanceSpending, initialBudget.storageSpending,
                        initialBudget.storageQuota, requestedBudget.instanceSpending, requestedBudget.storageSpending,
                        requestedBudget.storageQuota, message, this.#clock(), this.#clock(), 'PENDING', storedUsername(username),
                    ]
                )
            }
        })
    }

    budgetUpdateRequest(username) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT requested_monthly_instance, requested_monthly_storage, requested_storage_quota, message, creation_time, update_time
                    FROM budget_update_request
                    WHERE username = $1 and state = 'PENDING'`,
                [username]
            )
            // Last PENDING row wins.
            return rows.reduce((_acc, row) => toBudgetUpdateRequest(row), null)
        })
    }

    pendingRequestCount() {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                'SELECT count(*)::integer AS count FROM budget_update_request WHERE state = $1', ['PENDING']
            )
            return rows[0].count
        })
    }

    // Handled requests, and changes made without one, which have neither message nor requested budget.
    budgetHistory(username) {
        return this.#db.withConnection(async connection => {
            const {rows} = await connection.query(
                `SELECT *
                    FROM budget_update_request
                    WHERE username = $1 AND state = 'CLOSED'
                    ORDER BY update_time DESC, creation_time DESC`,
                [username]
            )
            return rows.map(toBudgetHistoryEntry)
        })
    }

    spendingReport() {
        return this.#db.withConnection(async connection => {
            const requests = await this.#budgetUpdateRequests(connection)
            const report = {}
            const {rows} = await connection.query(
                `SELECT u.username, s.instance_spending, s.storage_spending, s.storage_usage,
                       COALESCE(b.monthly_instance, d.monthly_instance) AS monthly_instance,
                       COALESCE(b.monthly_storage, d.monthly_storage) AS monthly_storage,
                       COALESCE(b.storage_quota, d.storage_quota) AS storage_quota
                FROM (
                    SELECT username FROM user_spending
                    UNION
                    SELECT DISTINCT username FROM budget_update_request
                    UNION
                    SELECT username FROM user_budget
                ) AS u
                LEFT JOIN user_spending s ON s.username = u.username
                LEFT JOIN default_user_budget d ON TRUE
                LEFT JOIN user_budget b ON b.username = u.username`
            )
            for (const row of rows) {
                report[row.username] = userSpendingReportDto({
                    username: row.username,
                    instanceSpending: row.instance_spending ?? 0,
                    storageSpending: row.storage_spending ?? 0,
                    storageUsage: row.storage_usage ?? 0,
                    instanceBudget: row.monthly_instance ?? 0,
                    storageBudget: row.monthly_storage ?? 0,
                    storageQuota: row.storage_quota ?? 0,
                    costPerGbMonth: STORAGE_COST_PER_GB_MONTH,
                    budgetUpdateRequest: requests[row.username],
                })
            }
            return report
        })
    }

    // Saves and requests for one user's budget run one at a time, each in its own transaction: under READ COMMITTED,
    // the budget and pending request that one read could otherwise change before it commits. An advisory lock, since
    // a user on the default budget has no row to lock.
    #withUserLock(username, write) {
        return this.#db.withTransaction(async connection => {
            await connection.query(
                'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [`user_budget_${storedUsername(username)}`]
            )
            return await write(connection)
        })
    }

    #toStorageUse(row) {
        return storageUseDto({
            gbHours: row?.gb_hours ?? 0,
            gb: row?.storage_used ?? 0,
            updateTime: row?.update_time ? new Date(row.update_time) : this.#clock(),
        })
    }

    async #userBudget(connection, username) {
        const {rows: userRows} = await connection.query(
            `SELECT monthly_instance, monthly_storage, storage_quota
                FROM user_budget
                WHERE username = $1`,
            [username]
        )
        let row = userRows[0]
        if (!row) {
            const {rows: defaultRows} = await connection.query(
                `SELECT monthly_instance, monthly_storage, storage_quota
                    FROM default_user_budget`
            )
            row = defaultRows[0]
        }
        return toBudget(row)
    }

    async #closeBudgetUpdateRequest(connection, username, finalBudget, closedBy) {
        const {rowCount} = await connection.query(
            `UPDATE budget_update_request
                SET final_monthly_instance = $1, final_monthly_storage = $2, final_storage_quota = $3, update_time = $4, closed_by = $5, state = 'CLOSED'
                WHERE username = $6 and state = 'PENDING'`,
            [
                finalBudget.instanceSpending, finalBudget.storageSpending, finalBudget.storageQuota,
                this.#clock(), storedUsername(closedBy), username,
            ]
        )
        return rowCount > 0
    }

    #insertChangeWithoutRequest(connection, {username, previousBudget, budget, closedBy}) {
        const now = this.#clock()
        return connection.query(
            `INSERT INTO budget_update_request(id, username, state, initial_monthly_instance, initial_monthly_storage, initial_storage_quota, final_monthly_instance, final_monthly_storage, final_storage_quota, closed_by, creation_time, update_time)
                VALUES($1, $2, 'CLOSED', $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
            [
                crypto.randomUUID(), storedUsername(username),
                previousBudget.instanceSpending, previousBudget.storageSpending, previousBudget.storageQuota,
                budget.instanceSpending, budget.storageSpending, budget.storageQuota,
                storedUsername(closedBy), now,
            ]
        )
    }

    async #budgetUpdateRequests(connection) {
        const {rows} = await connection.query(
            `SELECT username, requested_monthly_instance, requested_monthly_storage, requested_storage_quota, message, creation_time, update_time
                FROM budget_update_request
                WHERE state = 'PENDING'`
        )
        const requests = {}
        for (const row of rows) {
            requests[row.username] = toBudgetUpdateRequest(row)
        }
        return requests
    }
}

const toBudgetUpdateRequest = row => budgetUpdateRequestDto({
    message: row.message,
    instanceSpending: row.requested_monthly_instance,
    storageSpending: row.requested_monthly_storage,
    storageQuota: row.requested_storage_quota,
    creationTime: toDate(row.creation_time),
    updateTime: toDate(row.update_time),
})

const toBudgetHistoryEntry = row => budgetHistoryEntryDto({
    id: row.id,
    message: row.message,
    previous: budgetDto({
        instanceSpending: row.initial_monthly_instance,
        storageSpending: row.initial_monthly_storage,
        storageQuota: row.initial_storage_quota,
    }),
    requested: row.message === null ? null : budgetDto({
        instanceSpending: row.requested_monthly_instance,
        storageSpending: row.requested_monthly_storage,
        storageQuota: row.requested_storage_quota,
    }),
    assigned: budgetDto({
        instanceSpending: row.final_monthly_instance,
        storageSpending: row.final_monthly_storage,
        storageQuota: row.final_storage_quota,
    }),
    closedBy: row.closed_by,
    creationTime: toDate(row.creation_time),
    updateTime: toDate(row.update_time),
})

const isSameBudget = (budget, otherBudget) =>
    budget.instanceSpending === otherBudget.instanceSpending
        && budget.storageSpending === otherBudget.storageSpending
        && budget.storageQuota === otherBudget.storageQuota

const toDate = value => value ? new Date(value) : null

// Only the legacy import writes a default_user_budget row, so a fresh install has none. Users without their
// own budget then get a zero budget, the "no default budget" policy the legacy schema settled on.
const toBudget = row => budgetDto({
    instanceSpending: row?.monthly_instance ?? 0,
    storageSpending: row?.monthly_storage ?? 0,
    storageQuota: row?.storage_quota ?? 0,
})
