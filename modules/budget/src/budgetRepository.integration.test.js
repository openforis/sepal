import assert from 'node:assert/strict'
import {join} from 'node:path'
import {after, before, beforeEach, describe, test} from 'node:test'

import {configureNoLogging} from '#sepal/log'
import {dirName} from '#sepal/path'
import {createTestDb} from '#sepal/testSupport/db/testDb'

import {BudgetRepository} from './budgetRepository.js'
import {budget, storageUse, userSpendingReport} from './dto.js'
import {OpenSessionUseRepository} from './openSessionUse.js'
import {STORAGE_COST_PER_GB_MONTH} from './pricing.js'

// Direct SQL appears only where a public read cannot show what was stored: the initial and final figures
// of a budget request, and whether a write replaced a row or added one.

describe('BudgetRepository', () => {
    let testDb
    let repository
    let sessionUse
    let now

    before(async () => {
        configureNoLogging()
        testDb = await createTestDb({name: 'budget_repository', migrations: MIGRATIONS_PATH, connections: 2})
    })

    beforeEach(async () => {
        await testDb.reset()
        now = new Date('2026-06-15T12:00:00Z')
        repository = new BudgetRepository(testDb.db, () => now)
        sessionUse = new OpenSessionUseRepository(testDb.db)
    })

    after(() => testDb?.remove())

    describe('userBudget', () => {
        test('falls back to the default budget when the user has none', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 20, storageQuota: 30}))

            const found = await repository.userBudget(OWNER)

            assert.deepEqual(found, {instanceSpending: 1, storageSpending: 20, storageQuota: 30})
        })

        test('prefers the user\'s own budget over the default', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 20, storageQuota: 30}))
            await repository.updateBudget(OWNER, budget({instanceSpending: 5, storageSpending: 50, storageQuota: 500}))

            const found = await repository.userBudget(OWNER)

            assert.deepEqual(found, {instanceSpending: 5, storageSpending: 50, storageQuota: 500})
        })

        test('gives a user with no budget a zero budget while no default is set', async () => {
            const found = await repository.userBudget(OWNER)

            assert.deepEqual(found, {instanceSpending: 0, storageSpending: 0, storageQuota: 0})
        })
    })

    describe('userInstanceUses', () => {
        test('ends a closed use at its close time and an open one at the current time', async () => {
            await givenUse('closed', {from: at('06-02'), to: at('06-03')})
            await givenUse('open', {from: at('06-04')})

            const uses = await repository.userInstanceUses(OWNER, 2026, 6)

            const closed = uses.find(use => use.from.getTime() === at('06-02').getTime())
            const open = uses.find(use => use.from.getTime() === at('06-04').getTime())
            assert.equal(closed.to.getTime(), at('06-03').getTime())
            assert.equal(open.to.getTime(), now.getTime())
        })

        test('returns only the uses overlapping the requested month', async () => {
            await givenUse('may', {from: at('05-10'), to: at('05-11')})
            await givenUse('june', {from: at('06-10'), to: at('06-11')})
            await givenUse('spanning', {from: at('05-28'), to: at('06-02')})

            const april = await fromTimes(2026, 4)
            const may = await fromTimes(2026, 5)
            const june = await fromTimes(2026, 6)
            const december = await fromTimes(2026, 12)

            assert.deepEqual(april, [])
            assert.deepEqual(may, isoTimes(at('05-10'), at('05-28')))
            assert.deepEqual(june, isoTimes(at('05-28'), at('06-10')))
            assert.deepEqual(december, [])
        })

        test('counts a use that is still open from its first month onwards', async () => {
            await givenUse('open', {from: at('05-10')})

            const april = await repository.userInstanceUses(OWNER, 2026, 4)
            const may = await repository.userInstanceUses(OWNER, 2026, 5)
            const june = await repository.userInstanceUses(OWNER, 2026, 6)

            assert.equal(april.length, 0)
            assert.equal(may.length, 1)
            assert.equal(june.length, 1)
        })

        test('returns only the given user\'s uses', async () => {
            await givenUse('owned', {from: at('06-01'), to: at('06-02')})
            await givenUse('another', {username: ANOTHER_OWNER, from: at('06-01'), to: at('06-02')})

            const uses = await repository.userInstanceUses(OWNER, 2026, 6)

            assert.equal(uses.length, 1)
            assert.equal(uses[0].instanceType, INSTANCE_TYPE)
        })
    })

    describe('storage use', () => {
        test('reports nothing used, as of now, for a month with nothing recorded', async () => {
            const use = await repository.userStorageUse(OWNER, 2026, 6)

            assert.equal(use.gbHours, 0)
            assert.equal(use.gb, 0)
            assert.equal(use.updateTime.getTime(), now.getTime())
        })

        test('records the figure under the month its update time falls in', async () => {
            await repository.updateUserStorageUse(OWNER, storageUse({gbHours: 12, gb: 3, updateTime: at('06-10')}))

            const use = await repository.userStorageUse(OWNER, 2026, 6)

            assert.equal(use.gbHours, 12)
            assert.equal(use.gb, 3)
            assert.equal(use.updateTime.getTime(), at('06-10').getTime())
        })

        test('replaces the figure already recorded for that month', async () => {
            await repository.updateUserStorageUse(OWNER, storageUse({gbHours: 12, gb: 3, updateTime: at('06-10')}))

            await repository.updateUserStorageUse(OWNER, storageUse({gbHours: 30, gb: 5, updateTime: at('06-20')}))

            const use = await repository.userStorageUse(OWNER, 2026, 6)
            const {rows} = await testDb.query('SELECT COUNT(*) AS c FROM user_monthly_storage')
            assert.equal(use.gbHours, 30)
            assert.equal(use.gb, 5)
            assert.equal(use.updateTime.getTime(), at('06-20').getTime())
            assert.equal(rows[0].c, 1)
        })

        test('reports the most recent month recorded', async () => {
            await repository.updateUserStorageUse(OWNER, storageUse({gbHours: 1, gb: 1, updateTime: at('05-10')}))
            await repository.updateUserStorageUse(OWNER, storageUse({gbHours: 2, gb: 2, updateTime: at('06-10')}))

            const use = await repository.lastUserStorageUse(OWNER)

            assert.equal(use.gbHours, 2)
        })
    })

    describe('spending', () => {
        test('replaces the whole report, dropping users it no longer names', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 10, storageQuota: 100}))
            await repository.saveSpendingReport({
                stale: spending({username: 'stale', instanceSpending: 9, storageSpending: 9, storageUsage: 9}),
            })

            await repository.saveSpendingReport({
                [OWNER]: spending({username: OWNER, instanceSpending: 1, storageSpending: 2, storageUsage: 3}),
                [ANOTHER_OWNER]: spending({username: ANOTHER_OWNER, instanceSpending: 4, storageSpending: 5, storageUsage: 6}),
            })

            const report = await repository.spendingReport()
            assert.deepEqual(Object.keys(report).sort(), [OWNER, ANOTHER_OWNER])
            assert.equal(report[OWNER].instanceSpending, 1)
            assert.equal(report[ANOTHER_OWNER].storageUsage, 6)
        })

        test('updates a user already in the report and adds nobody', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 10, storageQuota: 100}))
            await repository.saveSpendingReport({
                [OWNER]: spending({username: OWNER, instanceSpending: 0, storageSpending: 0, storageUsage: 0}),
            })

            await repository.updateSpendingReport(OWNER, spending({username: OWNER, instanceSpending: 9, storageSpending: 8, storageUsage: 7}))
            await repository.updateSpendingReport('ghost', spending({username: 'ghost', instanceSpending: 1, storageSpending: 1, storageUsage: 1}))

            const report = await repository.spendingReport()
            assert.deepEqual(Object.keys(report), [OWNER])
            assert.equal(report[OWNER].instanceSpending, 9)
            assert.equal(report[OWNER].storageUsage, 7)
        })

        test('reports everyone known to spending, budgets or requests, with their effective budget and pending request', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 10, storageQuota: 100}))
            await repository.saveSpendingReport({
                [OWNER]: spending({username: OWNER, instanceSpending: 3, storageSpending: 4, storageUsage: 5}),
            })
            await repository.updateBudget(OWNER, budget({instanceSpending: 7, storageSpending: 70, storageQuota: 700}))
            await repository.requestBudgetUpdate(ANOTHER_OWNER, 'more', budget({instanceSpending: 2, storageSpending: 2, storageQuota: 2}))

            const report = await repository.spendingReport()

            assert.deepEqual(Object.keys(report).sort(), [OWNER, ANOTHER_OWNER])
            assert.equal(report[OWNER].instanceSpending, 3)
            assert.equal(report[OWNER].instanceBudget, 7)
            assert.equal(report[OWNER].storageQuota, 700)
            assert.equal(report[OWNER].budgetUpdateRequest, undefined)
            assert.equal(report[OWNER].costPerGbMonth, STORAGE_COST_PER_GB_MONTH)
            assert.equal(report[ANOTHER_OWNER].costPerGbMonth, STORAGE_COST_PER_GB_MONTH)
            assert.equal(report[ANOTHER_OWNER].instanceSpending, 0)
            assert.equal(report[ANOTHER_OWNER].instanceBudget, 1)
            assert.equal(report[ANOTHER_OWNER].storageQuota, 100)
            assert.equal(report[ANOTHER_OWNER].budgetUpdateRequest.message, 'more')
        })

        test('reports users with a zero budget while no default is set', async () => {
            await repository.saveSpendingReport({
                [OWNER]: spending({username: OWNER, instanceSpending: 3, storageSpending: 4, storageUsage: 5}),
            })

            const report = await repository.spendingReport()

            assert.deepEqual(Object.keys(report), [OWNER])
            assert.equal(report[OWNER].instanceSpending, 3)
            assert.equal(report[OWNER].instanceBudget, 0)
            assert.equal(report[OWNER].storageQuota, 0)
        })
    })

    describe('budget update requests', () => {
        // The figures a request was opened against, and the ones it was granted, are not part of a pending
        // request.
        test('records the budget in force when the request was made', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 1, storageQuota: 1}))
            await repository.updateBudget(OWNER, budget({instanceSpending: 5, storageSpending: 50, storageQuota: 500}))

            await repository.requestBudgetUpdate(OWNER, 'please more',
                budget({instanceSpending: 10, storageSpending: 100, storageQuota: 1000}))

            const rows = (await storedRequests(OWNER)).filter(({state}) => state === 'PENDING')
            assert.equal(rows.length, 1)
            assert.equal(rows[0].initial_monthly_instance, 5)
            assert.equal(rows[0].initial_storage_quota, 500)
            assert.equal(rows[0].requested_monthly_instance, 10)
            assert.equal(rows[0].message, 'please more')
        })

        test('replaces a pending request rather than adding a second', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 1, storageQuota: 1}))
            await repository.requestBudgetUpdate(OWNER, 'first', budget({instanceSpending: 2, storageSpending: 2, storageQuota: 2}))

            await repository.requestBudgetUpdate(OWNER, 'second', budget({instanceSpending: 9, storageSpending: 9, storageQuota: 9}))

            const rows = await storedRequests(OWNER)
            assert.equal(rows.length, 1)
            assert.equal(rows[0].message, 'second')
            assert.equal(rows[0].requested_monthly_instance, 9)
        })

        test('reports the pending request', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 1, storageQuota: 1}))
            await repository.requestBudgetUpdate(OWNER, 'give me', budget({instanceSpending: 7, storageSpending: 8, storageQuota: 9}))

            const request = await repository.budgetUpdateRequest(OWNER)

            assert.equal(request.message, 'give me')
            assert.equal(request.instanceSpending, 7)
            assert.equal(request.storageQuota, 9)
        })

        test('reports no pending request when there is none', async () => {
            const request = await repository.budgetUpdateRequest('nobody')

            assert.equal(request, null)
        })

        test('counts the pending requests of all users', async () => {
            await repository.requestBudgetUpdate(OWNER, 'mine', limits(9))
            await repository.requestBudgetUpdate(ANOTHER_OWNER, 'mine too', limits(9))
            await repository.updateBudget(OWNER, limits(9), ADMIN)

            const count = await repository.pendingRequestCount()

            assert.equal(count, 1)
        })

        test('applies the new budget and closes the pending request with the granted figures', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 1, storageQuota: 1}))
            await repository.requestBudgetUpdate(OWNER, 'want', budget({instanceSpending: 9, storageSpending: 9, storageQuota: 9}))

            await repository.updateBudget(OWNER, budget({instanceSpending: 6, storageSpending: 60, storageQuota: 600}))

            const applied = await repository.userBudget(OWNER)
            const rows = await storedRequests(OWNER)
            const pending = await repository.budgetUpdateRequest(OWNER)
            assert.deepEqual(applied, {instanceSpending: 6, storageSpending: 60, storageQuota: 600})
            assert.equal(rows[0].state, 'CLOSED')
            assert.equal(rows[0].final_monthly_instance, 6)
            assert.equal(rows[0].final_storage_quota, 600)
            assert.equal(pending, null)
        })
    })

    describe('budgetHistory', () => {
        test('records a handled request with its reason, limits and admin', async () => {
            await repository.updateBudget(OWNER, limits(1), ADMIN)
            await repository.requestBudgetUpdate(OWNER, 'national mosaics', limits(9))
            now = at('06-20')
            await repository.updateBudget(OWNER, limits(6), ADMIN)

            const [entry] = await repository.budgetHistory(OWNER)

            assert.equal(entry.message, 'national mosaics')
            assert.deepEqual(entry.previous, limits(1))
            assert.deepEqual(entry.requested, limits(9))
            assert.deepEqual(entry.assigned, limits(6))
            assert.equal(entry.closedBy, ADMIN)
            assert.equal(entry.updateTime.getTime(), at('06-20').getTime())
        })

        test('records a change made without a request, from the default budget', async () => {
            await repository.updateDefaultBudget(limits(1))
            await repository.updateBudget(OWNER, limits(5), ADMIN)

            const history = await repository.budgetHistory(OWNER)

            assert.equal(history.length, 1)
            assert.equal(history[0].message, null)
            assert.equal(history[0].requested, null)
            assert.deepEqual(history[0].previous, limits(1))
            assert.deepEqual(history[0].assigned, limits(5))
            assert.equal(history[0].closedBy, ADMIN)
        })

        test('does not record a save that changes nothing', async () => {
            await repository.updateBudget(OWNER, limits(5), ADMIN)

            await repository.updateBudget(OWNER, limits(5), ADMIN)

            const history = await repository.budgetHistory(OWNER)
            assert.equal(history.length, 1)
        })

        test('records a change to a single limit', async () => {
            await repository.updateBudget(OWNER, limits(5), ADMIN)

            await repository.updateBudget(OWNER, {...limits(5), storageQuota: 6}, ADMIN)

            const history = await repository.budgetHistory(OWNER)
            assert.equal(history.length, 2)
        })

        test('records a request rejected in full', async () => {
            await repository.updateBudget(OWNER, limits(5), ADMIN)
            await repository.requestBudgetUpdate(OWNER, 'more', limits(9))
            now = at('06-20')
            await repository.updateBudget(OWNER, limits(5), ADMIN)

            const [entry] = await repository.budgetHistory(OWNER)

            assert.deepEqual(entry.previous, limits(5))
            assert.deepEqual(entry.requested, limits(9))
            assert.deepEqual(entry.assigned, limits(5))
        })

        test('lists the newest first, leaving out pending requests and other users', async () => {
            now = at('06-01')
            await repository.updateBudget(OWNER, limits(1), ADMIN)
            now = at('06-02')
            await repository.updateBudget(OWNER, limits(2), ADMIN)
            await repository.updateBudget(ANOTHER_OWNER, limits(3), ADMIN)
            await repository.requestBudgetUpdate(OWNER, 'pending', limits(9))

            const history = await repository.budgetHistory(OWNER)

            assert.deepEqual(history.map(({assigned}) => assigned), [limits(2), limits(1)])
        })

        test('finds the history whatever the case of the username', async () => {
            await repository.updateBudget(OWNER, limits(5), ADMIN)

            const history = await repository.budgetHistory(OWNER.toUpperCase())

            assert.equal(history.length, 1)
        })

        test('keeps the old budget when recording fails', async () => {
            await repository.updateBudget(OWNER, limits(1), ADMIN)

            // Postgres refuses a null character in text, so the entry cannot be stored.
            const save = repository.updateBudget(OWNER, limits(5), 'admin\u0000')

            await assert.rejects(save)
            assert.deepEqual(await repository.userBudget(OWNER), limits(1))
        })
    })

    // Racing is a matter of timing, so each case is tried by many users.
    describe('writes for the same user at the same time', () => {
        beforeEach(() => {
            let seconds = 0
            repository = new BudgetRepository(testDb.db, () => new Date(at('06-01').getTime() + 1000 * seconds++))
        })

        test('each saved budget is recorded as following the one before it', async () => {
            for (const username of RACING_USERS) {
                await Promise.all([
                    repository.updateBudget(username, limits(5), ADMIN),
                    repository.updateBudget(username, limits(7), ADMIN)
                ])

                const [last, first] = await repository.budgetHistory(username)
                assert.deepEqual(first.previous, limits(0))
                assert.deepEqual(last.previous, first.assigned)
                assert.deepEqual(await repository.userBudget(username), last.assigned)
            }
        })

        test('a request holds the budget in force when it was made', async () => {
            for (const username of RACING_USERS) {
                await repository.updateBudget(username, limits(1), ADMIN)
                await Promise.all([
                    repository.updateBudget(username, limits(5), ADMIN),
                    repository.requestBudgetUpdate(username, 'more', limits(9))
                ])
                await repository.updateBudget(username, limits(6), ADMIN)

                const [last, before] = await repository.budgetHistory(username)
                assert.deepEqual(last.previous, before.assigned)
            }
        })

        test('two first requests leave a single pending one', async () => {
            for (const username of RACING_USERS) {
                await Promise.all([
                    repository.requestBudgetUpdate(username, 'more', limits(8)),
                    repository.requestBudgetUpdate(username, 'more', limits(9))
                ])

                const rows = await storedRequests(username)
                assert.equal(rows.length, 1)
            }
        })
    })

    describe('updateDefaultBudget', () => {
        test('keeps the default budget as a single row', async () => {
            await repository.updateDefaultBudget(budget({instanceSpending: 1, storageSpending: 2, storageQuota: 3}))

            await repository.updateDefaultBudget(budget({instanceSpending: 10, storageSpending: 20, storageQuota: 30}))

            const found = await repository.userBudget('nobody')
            const {rows} = await testDb.query('SELECT COUNT(*) AS c FROM default_user_budget')
            assert.deepEqual(found, {instanceSpending: 10, storageSpending: 20, storageQuota: 30})
            assert.equal(rows[0].c, 1)
        })
    })

    const givenUse = async (sessionId, {username = OWNER, from, to = null}) => {
        await sessionUse.openSession({sessionId, username, instanceType: INSTANCE_TYPE, from})
        if (to) {
            await sessionUse.closeSession({sessionId, to})
        }
    }

    const fromTimes = async (year, month) =>
        (await repository.userInstanceUses(OWNER, year, month))
            .map(use => use.from.toISOString()).sort()

    const isoTimes = (...dates) => dates.map(date => date.toISOString()).sort()

    // Only for the figures the request DTO leaves out: what the budget was when it was opened, and what
    // it became when it was granted.
    const storedRequests = async username => {
        const {rows} = await testDb.query('SELECT * FROM budget_update_request WHERE username = $1', [username])
        return rows
    }

    const spending = ({username, instanceSpending, storageSpending, storageUsage}) => userSpendingReport({
        username, instanceSpending, storageSpending, storageUsage,
        instanceBudget: 0, storageBudget: 0, storageQuota: 0, costPerGbMonth: 0,
        budgetUpdateRequest: null,
    })

    const limits = value => budget({instanceSpending: value, storageSpending: value, storageQuota: value})

    const at = monthDay => new Date(`2026-${monthDay}T00:00:00Z`)

    const OWNER = 'alice'
    const ANOTHER_OWNER = 'bob'
    const ADMIN = 'admin'
    const RACING_USERS = Array.from({length: 30}, (_, i) => `racer${i}`)
    const INSTANCE_TYPE = 't2.small'

    const MIGRATIONS_PATH = join(dirName(import.meta.url), '../migrations')
})
