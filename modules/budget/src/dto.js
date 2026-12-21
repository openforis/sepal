const budget = ({instanceSpending, storageSpending, storageQuota}) => ({
    instanceSpending,
    storageSpending,
    storageQuota,
})

const userInstanceSpending = ({username, spending, budget}) => ({
    username,
    spending,
    budget,
    isBudgetExceeded: spending >= budget,
})

const userStorageUse = ({username, spending, use, budget, quota}) => ({
    username,
    spending,
    use,
    budget,
    quota,
    isBudgetExceeded: spending >= budget,
    isQuotaExceeded: use > quota,
})

const storageUse = ({gbHours, gb, updateTime}) => ({
    gbHours,
    gb,
    updateTime,
})

const instanceUse = ({instanceType, from, to}) => ({
    instanceType,
    from,
    to,
})

const userSpendingReport = ({
    username,
    instanceSpending,
    storageSpending,
    storageUsage,
    instanceBudget,
    storageBudget,
    storageQuota,
    costPerGbMonth,
    budgetUpdateRequest,
}) => ({
    username,
    instanceSpending,
    storageSpending,
    storageUsage,
    instanceBudget,
    storageBudget,
    storageQuota,
    costPerGbMonth,
    budgetUpdateRequest,
})

const budgetUpdateRequest = ({
    message,
    instanceSpending,
    storageSpending,
    storageQuota,
    creationTime,
    updateTime,
}) => ({
    message,
    instanceSpending,
    storageSpending,
    storageQuota,
    creationTime,
    updateTime,
})

const budgetHistoryEntry = ({
    id,
    message,
    previous,
    requested,
    assigned,
    closedBy,
    creationTime,
    updateTime,
}) => ({
    id,
    message,
    previous,
    requested,
    assigned,
    closedBy,
    creationTime,
    updateTime,
})

// current.storageQuota deliberately carries the storage USAGE, not the quota; the quota is under
// budget.storageQuota. budgetUpdateRequest is normalised to null so JSON.stringify keeps the key.
const spendingAsMap = spending => ({
    current: {
        instanceSpending: spending.instanceSpending,
        storageSpending: spending.storageSpending,
        storageQuota: spending.storageUsage,
    },
    budget: {
        instanceSpending: spending.instanceBudget,
        storageSpending: spending.storageBudget,
        storageQuota: spending.storageQuota,
    },
    budgetUpdateRequest: spending.budgetUpdateRequest ?? null,
})

export {
    budget,
    budgetHistoryEntry,
    budgetUpdateRequest,
    instanceUse,
    spendingAsMap,
    storageUse,
    userInstanceSpending,
    userSpendingReport,
    userStorageUse,
}
