# CLAUDE.md - modules/budget

Event-driven budget service. Tracks
instance + storage spending and enforces monthly budgets; owns the `budget` Postgres schema (Postgrator).

Instance spending is elapsed hours × hourly rate, without rounding durations or individual costs.
The interval runs from session creation to closure, including startup. Existing usage is recalculated
from its saved timestamps; no billing migration is needed. Cached spending reports refresh through
the normal event/hourly rebuild, while live budget checks calculate from usage directly.

## Database migrations

`migrations/` holds the Postgres schema stream; see [docs/database-migrations.md](../../docs/database-migrations.md).

## Commands
- `npm test` — Node test runner (TZ=UTC)
- `sepal build budget` / `sepal start budget` / `sepal logs budget -r`

## Routes
- `GET /budget/report` [admin], `POST /budget` [admin], `POST /budget/requestUpdate` [user]
- `GET /budget/history/:username` [admin] — closed `budget_update_request` rows, newest first, as
  `{id, message, previous, requested, assigned, closedBy, creationTime, updateTime}`. A row without a message
  (`requested` null too) is a change an admin made without a request; `closedBy` is null on rows closed before it
  was recorded
- `GET /budget/spending/:username` [admin] — internal 8-field Spending DTO (used by the ssh-gateway menu)
- `POST /budget/check/:username` [admin] — internal live over-budget verdict
  `{username, exceeded, reason}`, `reason` ∈ `INSTANCE_BUDGET | STORAGE_BUDGET | STORAGE_QUOTA | null`.
  The worker calls this before granting a session (`workerSession/budgetClient.js`); the reason
  strings are a cross-module contract mapped back to typed errors in `workerSession/budgetErrors.js`.
  Same short-circuit order as `budgetManager.check`: instance budget → storage budget → storage quota.
  Body `{openSessions: [{sessionId, instanceType, creationTime}]}` — the user's open sessions,
  opened in `open_session_use` before the verdict, since a just-requested session's
  WorkerSessionRequested event may not have arrived yet.
- `GET /ws` — gateway virtual-websocket endpoint (module `budget`): pushes
  `{spending, budgetUpdateRequest}` to GUI subscribers on subscribe, on `{refresh: true}`, and on
  every `spending$` emission (session/storage/budget changes + hourly rebuild).
  Every subscriber also gets `pendingBudgetRequests`, the number pending over all users: with the snapshot on
  subscribe and refresh, and on its own whenever any user's budget or budget request changes.
  An admin subscription that sends `{watchUsers: true}` also gets `{userBudget: {username, quota}}`, `quota` being
  the user's `GET /budget/report` entry, whenever any user's budget or budget request changes

## Events
- Subscribes: workerSession.WorkerSessionRequested, workerSession.WorkerSessionActivated,
  workerSession.WorkerSessionClosed, storage.size
- Publishes: budget.UserBudgetExceeded, budget.UserBudgetCleared (level-triggered): every minute
  for users with open sessions (the worker closes an over-budget user's sessions on each Exceeded),
  hourly for every user

## Schema `budget`
- user_budget, default_user_budget, user_monthly_storage, user_spending, budget_update_request
- open_session_use — event-sourced instance-use (replaces the worker `instance_use` view).
  Opened on WorkerSessionRequested (upsert keyed on session_id, re-asserted by
  WorkerSessionActivated) so a session is billed from its creationTime even if it never activates.
