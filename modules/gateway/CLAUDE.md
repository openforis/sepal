# CLAUDE.md - modules/gateway

HTTP gateway/reverse proxy. Entry point for all API traffic. Uses **Express** (not Koa like other modules).

## Commands

```bash
npm test              # Node test runner
npm run testWatch     # Node test runner watch mode
```

The composed credential test imports the real User routes and SSH-key handler. For development, install both
modules' dependencies in dev-env before running the Gateway suite:

```bash
sepal npm-install user gateway
sepal npm-test gateway
```

Gateway's development override mounts `modules/user` read-only, including its installed dependencies. The CI test
image installs that module separately; the Gateway production image does not include it.

## Key Architecture

### Entry Point
`src/main.js` - Initializes Redis, Express app, WebSocket server, and RabbitMQ connection.

### Middleware Chain
Session (Redis-backed) -> User injection -> Auth -> Google token refresh -> Proxy

### Proxy Configuration
- `config/endpoints.js`: Defines all 25+ HTTP proxy routes and 2 WebSocket routes with auth requirements, timeouts, and caching
- `config/modules.json`: Maps module names to Docker hostnames (e.g., `"gee": "gee"`, `"taskManager": "task-manager"`)
- `src/proxy.js`: Creates `http-proxy-middleware` instances per endpoint. Sets `sepal-user` header with user JSON for downstream services.
- Both WebSocket proxy paths log resets after an observed clean client close at DEBUG. Socket destruction alone
  does not establish cancellation: upstream response failures can destroy it before reporting the error. Live upstream
  resets, refused connections and response-stream failures stay at ERROR. The static proxy retains HPM's default safety/event/request logging plugins,
  with error logging owned by SEPAL's callback. Sandbox WebSocket resolution/start failures are logged even after
  the client closes; nothing is written to a closed socket.

### WebSocket Architecture (6 files)
Three-layer WebSocket system:
1. **Uplink** (`websocket-uplink.js`): Gateway connects TO each module. Heartbeat every 1s. Auto-reconnects.
2. **Downlink** (`websocket-downlink.js`): Browser clients connect TO gateway. Heartbeat every 10s. Tracks USER_UP/DOWN events.
3. **Events** (`websocket-events.js`): Routes events between clients and modules (MODULE_UP/DOWN, USER_UP/DOWN, SUBSCRIPTION_UP/DOWN, GOOGLE_ACCESS_TOKEN_*).

Client registry in `websocket-client.js` (in-memory, keyed by clientId). Server registry in `websocket-server.js` (keyed by module name).

**gui version** (`guiVersion.js`, `guiVersionRoute.js`): the gui is not an uplink module, so it gets no user data. The
gateway reads `http://gui/version.json` once it listens, retrying while the gui cannot answer, and again on each
`POST /gui/started`, which the gui container sends when it starts. That route sits outside `/api`, so Caddy never
forwards it. Browsers get the version as a `guiVersion` event when they connect and whenever it changes, and compare
it with their own. GUIs from before this report a build number instead, and get `clientVersionMismatch`.

### Sandbox App Routing
- `sandboxSessionManager.resolveTarget` attributes a proxied sandbox request to a host in this
  order: kernel-id probe (Jupyter `/api/kernels/:id/` paths, probes candidate hosts) → app-path
  prefix match → `Referer` header prefix match → single-host fallback among that endpoint's
  associations. Otherwise it returns no target; it never picks an arbitrary active session.
- `POST /api/sandbox/start` (`sandboxStartRoute.js`) takes query params `endpoint`, `appPath`,
  `appLabel`, `sessionId`, `instanceType` and returns `{id, status, reused?}`; `reused: true` means
  an explicit `sessionId`/`instanceType` pick was overridden by a winning live association or a
  concurrent-start race. Omitting `appPath` keeps the legacy reuse-any-session behavior.
- `DELETE /api/sandbox/start?appPath=…&clientId=…` → 204: releases the app ↔ session binding
  (GUI tab close, or a takeover before re-opening the app elsewhere) via worker
  `DELETE /sessions/app` and drops the cached app entry; the session stays open, so the app
  can be re-opened on a different instance.
- **Lazy sandbox servers**: `rstudio`/`shiny`/`jupyter` are started on first use, so the proxy
  calls `sandboxSessionManager.ensureServerStarted` BEFORE forwarding a request (both the HTTP
  and the ws-upgrade path) — `resolveTarget` returns `sessionId` for that. Pre-flight rather than
  retry-on-refused: httpxy has already begun consuming the request stream by the time a
  connection error surfaces, so a bodied request could never be replayed. The ensure is memoized
  per `(sessionId, endpoint)`, so it costs one worker round-trip and a Set lookup thereafter; a
  failed ensure answers 502 (socket closed on ws) and is not cached.
- `POST /api/sandbox/server?sessionId=…&endpoint=…` → 204 once the endpoint's server is
  listening (same `ensureServerStarted`; 4xx passed through, other failures 502). The GUI calls
  it once the session is ACTIVE so the app tab can show "starting server" as its own phase;
  `startApp` itself never starts a server, and the proxy remains the authoritative gate.
- **App ↔ client ownership (worker-owned)**: the downlink sends each browser its
  gateway-minted `clientId` right after ws connect; the GUI tags `POST`/`DELETE
  /api/sandbox/start` with it and the worker stores it on the association
  (`session_app.client_id`). On clientDown the WORKER dissociates that client's apps (the
  gateway only broadcasts the event). `startApp` hitting an existing association still calls
  the worker associate to refresh ownership (reconnect re-assert). The
  `gateway.sessionAppDissociated` subscriber drops the cached app entry on every
  dissociation and, when the owner ≠ requester (takeover), unicasts `workerSessionAppDissociated
  {appPath, sessionId}` to the owner client, whose GUI closes the app's tab. The reconnect
  re-assert sends `reassert=true`, which the gateway forwards in the associate body: the worker
  refreshes ownership but moves NO deadline, since the socket dropping is not a user opening an
  app. Only the literal `'true'` counts, so a garbled report reads as a real open.
- **Interaction reporting** (`sandboxInteractionRoute.js`, `POST /api/sandbox/interaction?sessionId=&observable=`):
  the GUI reports real input events observed inside an app iframe; the gateway sets the marker its
  existing 30 s heartbeat loop already carries, and the beat sends `{interaction: true}`. A
  PROXIED REQUEST IS NOT AN INTERACTION — JupyterLab and RStudio poll continuously, and counting
  those is what made an open tab immortal (`sandboxSessionManager.test.js` pins this). The one
  exception is a session the GUI declared `observable=false` (a genuinely cross-origin app), for
  which proxied requests are counted as before; the declaration has a short TTL and the default
  with no report is observable.
- Forwards `workerSession.WorkerSessionClosed` to the user's browsers as
  `{event: {type: 'workerSessionClosed', data: {sessionId}}}` (username only selects the
  recipient clients), used by the GUI to close app tabs pinned to that session; the internal
  event (with username) is also republished on the bus as `systemEvent` (see `RABBITMQ.md`).

### Session Management
- Cookie: `SEPAL-SESSIONID`
- Redis store via `connect-redis`
- Session secret persisted in Redis (survives restarts)
- `src/session.js`: Logout destroys session, invalidate-other-sessions destroys all but current. Every destroyed session (also on `user.UserLocked`) is announced on `event$` as `loginSessionInvalidated {username, sessionId}` (the `workerSession*` events are the sandbox ones); browser websockets are bound to the session that upgraded them, so the tabs of that session get the event and are then closed — the GUI reloads on it
- `src/webSocketUpgrade.js`: Direct terminal and sandbox sockets also follow that login session's invalidation, including during asynchronous setup. Closing a proxy socket closes its upstream connection too. Global browser sockets keep their existing notification-before-close behavior.

### Authentication
- `src/authMiddleware.js`: HTTP Basic credentials, when present, are authenticated via POST to `http://user/authenticate` and win over the session's `sepal-user` (a login from a browser logged in as someone else must switch account); otherwise the injected `sepal-user` passes. A GUI login on a session held by another user replaces the session (`ensureSessionFor` in `session.js`)
- **Login throttling**: the user module throttles failed password logins per username at a client address and per client address (see
  `modules/user/src/loginThrottle.js`). The gateway sends `req.ip` as `clientIp` (`trust proxy` is 1: Caddy sets
  `X-Forwarded-For`) and passes the user module's 429 on to the client.
- **Password reset logs in**: `POST /api/user/password/reset` (`src/passwordResetRoute.js`) forwards to the user
  module and, when it accepts the token, starts the browser's session as that user (`src/userSession.js`, shared with
  `authMiddleware`). The reset proves control of the account's email, so no throttled login follows it.
- **Worker-session API keys**: Basic auth with an *empty* username treats the password as a worker-session
  api key, authenticated via `POST http://worker/sessions/api-key-authenticate`. The key resolves to
  `{username, sessionId, workerType}`; a key whose owner is not `ACTIVE` (e.g. locked) is refused
  with 401, as task-container keys (`task_…`, via task-manager) are; otherwise the user is injected as `sepal-user` and the session as
  `sepal-session` (`{sessionId, workerType}` — never the key, never a role). `sepal-session` is
  request-local: `userStore.userMiddleware` strips whatever the client sent, only successful key
  authentication sets it, and `src/proxy.js` forwards it on authenticated endpoints only.
- Worker-session and task API keys identify their owner without administrator privileges. `setRequestUser`
  removes `application_admin` and clears `admin`/`systemUser` when `req.authenticatedWithApiKey` is true,
  including after foreground Google-token refresh. Authentication sets this request-local flag only after
  successful key validation; the restriction does not depend on worker/task metadata. The cached account retains its full privileges;
  browser sessions and username/password authentication retain theirs.
- **Account management**: `setRequestUser` grants `account_management` to browser-session and username/password
  requests only. It strips that role from API-key requests on every injection, including Google-token refresh;
  cached account roles cannot grant it. User-service sensitive routes use the shared `requireAccountManagement`
  guard. Account management does not grant administrator access, and administrator identity alone does not grant
  account management to a workload key.
- `getApiKeyContext`/`setApiKeyContext`/`removeApiKeyContext` read, set and strip that key-derived metadata.
  `getBrowserSessionUsername`/`setBrowserSessionUsername` access the separate cookie-backed login session.
  `API_KEY_CONTEXT_HEADER` retains the `sepal-session` wire name because external sandbox apps may read it;
  browser login uses the separate `SEPAL-SESSIONID` cookie.
- **Metrics are admin-only**: `src/metricsAccess.js` answers 403 to any `/api/<module>/metrics[.json]` request
  from a user without `application_admin` (Prometheus scrapes as `sepaladmin`). Every Koa module serves
  `/metrics` behind its catch-all proxy, so the guard matches the path pattern, case-insensitively, not a list.
- **Internal user-module endpoints**: `/api/user/auth/*`, `/api/user/nss/*`, `/api/user/google/refresh-access-token` and
  `/api/user/sandbox-user` (`internalPaths` in `config/endpoints.js`) answer 404; only other modules call them,
  directly. `proxyEndpoints`
  registers the block itself, so it always precedes the `/api/user` proxy.
- **Google token exchange** (`src/googleTokenExchange.js`, `src/googleTokenRoute.js`, `POST /api/google/token`): an OAuth
  refresh-token grant whose refresh token is any API key `src/apiKeys.js` resolves (worker-session or task key), as
  google-auth's `external_account_authorized_user` credentials in sandboxes post it. Has the user module refresh the
  owner's grant, then answers with the token the account holds after it, rechecking the key and `ACTIVE` status. Registered before sessions and
  authentication: the Basic credentials google-auth sends are placeholders. See
  [sandbox Earth Engine credentials](../../docs/design/sandbox-earth-engine-credentials.md).
- **Google tokens in forwarded users**: the user cache and the `sepal-user` header keep only `accessToken`,
  `accessTokenExpiryDate` and `projectId` (`forwardableGoogleTokens` in `src/user.js`), also of cache entries and user
  module answers that still carry the refresh token; the startup scan (`normalizeCache`) removes it from stored entries.
  A refresh answer is merged only onto the grant the refresh started from (`applyGoogleTokenRefresh`), so a reconnect cached
  meanwhile survives it. A 204 drops the tokens from the cache; the user module alone revokes.
- **Websocket upgrades bypass Express**, so `src/webSocketUpgrade.js` repeats the guards for them: it strips
  `sepal-user` and `sepal-session`, refuses metrics paths, and proxies only endpoints marked `ws: true` in
  `config/endpoints.js` (plus `/api/ws` and the sandbox proxy); anything else is answered 404.
- `src/googleAccessToken.js`: Background token refresh monitor. Refreshes 10 min before expiry with exponential backoff retry.
- Both token-refresh paths use `userStore.updateGoogleTokens$` to merge tokens into the current cached user only
  while its Google credentials match those at the start of the refresh. Each retry after a competing cache write
  checks the credentials again. Foreground refresh failures reload the current identity. If the refresh succeeds
  but the cache write fails, the same credential check applies to the reloaded identity before forwarding.
- Initial user-cache loads use `SET NX`; a delayed backend response must use an already-populated cache entry rather than overwrite newer roles.
- Full user snapshots (reloads on `sepal-user-updated`, logins, password resets) replace the cached user only with a higher `revision`, by the same compare-and-set, and answer the user the cache then holds. An equal revision keeps the cached copy, which can carry Google tokens refreshed since; a snapshot without a revision only fills an empty cache. Only a write that lands announces `userUpdated` or token events. A write is announced in the same tick as its Redis reply and the single client replies in order, so announcements follow the order writes landed; a second Redis client or an await between reply and announcement would break that. An answer, a read's included, can reach its caller after a newer write was announced, so consumers that keep role knowledge order it by revision. Logins and resets proceed as the answered user, read again after the session is ensured (a session held by another user is replaced first); one no longer `ACTIVE` is refused with 401, no session and no `sepal-user`. Non-browser Basic logins and worker/task API keys offer their user-module answer the same way and proceed only as an `ACTIVE` answered user, without a browser session. A foreground token refresh does not forward a user who is no longer `ACTIVE`.
- `src/userStore.integration.test.js` runs against the Redis `GATEWAY_TEST_REDIS_URL` names, which must be disposable (each test writes and deletes its own `user:alice-<uuid>` key), and otherwise against `testSupport/memoryRedis.js`, which checks the rules but not atomicity.

### RabbitMQ
- Publishes: system events (USER_UP, USER_DOWN) via RxJS Subject
- Subscribes: `user.UserLocked` topic -> destroys all user sessions

## Non-Obvious Conventions

- **ESM**: Uses `import`/`export` (`"type": "module"`). JSON imports use import attributes (`import x from './foo.json' with {type: 'json'}`), and relative imports include the `.js` extension. A few CJS deps need workarounds: `prometheus-api-metrics` is loaded via `createRequire` (it reads `module.parent`, which is undefined under the ESM loader), and `micromatch`/`#sepal/rxjs` are default-imported then destructured (their named exports aren't statically detectable).
- **`#config/*` import map**: Config JSON files accessed via `import logConfig from '#config/log.json' with {type: 'json'}`.
- **Security headers**: Proxy sets CSP, HSTS, X-Content-Type-Options, Referrer-Policy on all responses.
- **User header injection**: Downstream services receive authenticated user as JSON in `sepal-user` request header. The gateway strips any client-injected values first.
- **`sepal-user-updated` response header**: When a downstream service sets this header, the gateway triggers a user refresh from the user module.
- **Tag utilities** (`src/tag.js`): Formatted log tags like `Client<username:ab12>`, `Subscription<user:id:sub>`.
- **Tests**: `src/rewrite.test.js` (Location header rewriting), `src/userStore.test.js`, `src/session.test.js`, `src/websocket-client.test.js`.
