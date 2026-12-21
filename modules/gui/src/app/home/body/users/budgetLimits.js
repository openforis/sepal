// The limits that make up a user's budget. Exact amounts: rounded ones could make a small change look like none.
export const BUDGET_LIMITS = [
    {name: 'instanceSpending', unit: 'US$/mo.', toText: amount => `$${amount}`},
    {name: 'storageSpending', unit: 'US$/mo.', toText: amount => `$${amount}`},
    {name: 'storageQuota', unit: 'GB', toText: amount => `${amount} GB`}
]
