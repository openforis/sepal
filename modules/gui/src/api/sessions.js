import {delete$, get$, post$} from '~/http-client'

import {moduleWebSocket$} from './ws.js'

export default {
    ws: () => moduleWebSocket$('worker/session'),

    usage$: () =>
        get$('/api/sessions/usage'),

    userUsage$: username =>
        get$(`/api/sessions/${username}/usage`),

    globalUsage$: () =>
        get$('/api/sessions/global-usage'),

    globalSessions$: () =>
        get$('/api/sessions/global-sessions'),

    // One session's usage since it started. `path` is the session's own, in the self or admin form
    // the report gave it.
    sessionUsage$: ({path}) =>
        get$(`/api/${path}/usage`),

    // Admin: stops any user's session.
    stopUserSession$: ({username, id}) =>
        delete$(`/api/sessions/${encodeURIComponent(username)}/session/${id}`),

    // The Extend button on the expiry notification. Answers 409 when no ACTIVE session matched,
    // so the caller can tell "extended" from "there was nothing left to extend".
    extendNow$: sessionId =>
        post$(`/api/sessions/session/${sessionId}/extend-now`),

    // Suppresses the escalation email and nothing else — the session still closes at T+grace.
    dismissExpiry$: sessionId =>
        post$(`/api/sessions/session/${sessionId}/dismiss-expiry`),

    // For each type the user ran recently, the cheaper type their last sessions on it would have
    // fitted, given the app's requirements.
    instanceTypeAdvice$: ({minCpuCount, minRamGiB, minGpuCount}) =>
        get$('/api/sessions/instance-type-advice', {query: {minCpuCount, minRamGiB, minGpuCount}}),

    // "Got it" on the usage advice: no email follows.
    dismissUsageAdvice$: sessionId =>
        post$(`/api/sessions/session/${sessionId}/dismiss-advice`),
}
