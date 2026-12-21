import {requireAdmin, requireAuth} from '#sepal/currentUser'

const registerBudgetRoutes = (router, api) => router
    .get('/budget/report', requireAdmin, api.report)
    .get('/budget/history/:username', requireAdmin, api.history)
    .post('/budget', requireAdmin, api.updateBudget)
    .post('/budget/requestUpdate', requireAuth, api.requestUpdate)
    .get('/budget/spending/:username', requireAdmin, api.spending)
    .post('/budget/check/:username', requireAdmin, api.check)

export {registerBudgetRoutes}
