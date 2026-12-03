import {msg} from '~/translate'
import {Notifications} from '~/widget/notifications'

import {CONFLICTED} from './saveCoordinator'

export const reportSaveProblem = (status, error) =>
    Notifications.error({
        timeout: 0,
        message: msg(status === CONFLICTED ? 'process.saveRecipe.conflict' : 'process.saveRecipe.error'),
        error
    })
