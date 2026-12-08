import {getLogger} from '#sepal/log'

const log = getLogger('currentUser')

const HEADER = 'sepal-user'
const ADMIN_ROLE = 'application_admin'
export const ACCOUNT_MANAGEMENT_ROLE = 'account_management'

export const parseCurrentUser = ctx => {
    const value = ctx.headers[HEADER]
    if (!value) {
        return null
    }
    try {
        return JSON.parse(value)
    } catch (error) {
        log.warn(`Invalid ${HEADER} header`, error.message)
        return null
    }
}

export const requireAuth = async (ctx, next) => {
    const user = parseCurrentUser(ctx)
    if (!user) {
        ctx.status = 401
        ctx.body = {message: `No "${HEADER}" header in request`}
        return
    }
    ctx.state.currentUser = user
    await next()
}

const requireRole = (role, message) => async (ctx, next) =>
    requireAuth(ctx, async () => {
        if (!(ctx.state.currentUser.roles || []).includes(role)) {
            ctx.status = 403
            ctx.body = {message}
            return
        }
        await next()
    })

export const requireAdmin = requireRole(ADMIN_ROLE, 'Admin role required')
export const requireAccountManagement = requireRole(ACCOUNT_MANAGEMENT_ROLE, 'Account management permission required')
