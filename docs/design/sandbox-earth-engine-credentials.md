# Sandbox Earth Engine credentials

Status: phase 1 implemented on `feat/sandbox-earth-engine-credentials`, not yet released. The stock Python client flow
passed a disposable probe in the sandbox image; live sandbox and app acceptance is pending. Phase 2 waits for releases
of pysepal and ee-client.

## Goal

A user connects their Google account and selects an Earth Engine project in SEPAL. Python in a terminal, Jupyter kernel
or app running in their sandbox can then use:

```python
import ee
ee.Initialize()
```

SEPAL keeps the Google OAuth refresh token, client ID and client secret in the user module. Code running as the user
receives short-lived access tokens for the user's existing Google grant, which carries every scope SEPAL was granted:
Earth Engine, Drive and project listing ([scopes](../../modules/user/src/googleOAuth.js)).

The legacy flow, which this replaces, publishes an access token and project in `~/.config/earthengine/credentials` in
the user's shared home, for SEPAL's fork of `earthengine-api`. It is retired in two phases: see [Rollout](#rollout).

## How it works

1. The worker provisions the sandbox with its [session API key](../../modules/worker/CLAUDE.md#session-api-keys) and
   the project selected when it starts. The user module's internal `/sandbox-user` serves the project with the
   sandbox's SSH public key, never the tokens.
2. Sandbox startup writes Application Default Credentials (ADC) to `/var/run/sepal/google-credentials.json`, readable
   by the sandbox user only, in a root-owned directory outside the shared home, and adds `GOOGLE_APPLICATION_CREDENTIALS`
   to `/etc/environment`. pam_env carries it into SSH logins and the Jupyter launcher's `sudo -i`, Jupyter kernels
   inherit it from the server, and R gets it through `Renviron.site`. Startup contacts neither SEPAL nor Google.
   [Sandbox startup](../../modules/sandbox/script/init_container.sh)
3. Stock `ee.Initialize()` finds ADC. When the client needs an access token, google-auth posts the key to SEPAL's
   Google token exchange, which answers with the owner's current access token. Earth Engine requests go directly from
   the sandbox to Google.

### Credentials file

| Field | Value |
| --- | --- |
| `type` | `external_account_authorized_user` |
| `token_url` | `https://$SEPAL_HOST/api/google/token` |
| `refresh_token` | The sandbox session API key |
| `client_id`, `client_secret` | Placeholders google-auth requires to refresh; the exchange ignores them. The client ID starts with a dash (`-sepal`): without a project, Earth Engine takes the client ID's text before its first dash as the project number |
| `quota_project_id` | The project selected when the sandbox started, when there is one |

`external_account_authorized_user` honours `token_url`. The similarly named `authorized_user` format always refreshes
with Google, and would send the SEPAL key there.

### Google token exchange

`POST /api/google/token` in the gateway takes the OAuth refresh-token grant google-auth sends, with a SEPAL API key as
its refresh token. Any key the gateway's API-key authentication resolves is accepted: worker-session keys, and task
keys. The owner is the one the issuing module names; browser cookies and caller-supplied usernames confer nothing, and
the placeholder Basic credentials google-auth sends are ignored, so the route precedes the gateway's authentication.
[Exchange](../../modules/gateway/src/googleTokenExchange.js) · [Route](../../modules/gateway/src/googleTokenRoute.js)

- The owner must be `ACTIVE`. The user module refreshes the grant when it expires within ten minutes. After that the
  key and the owner are checked again, so a session closed or an account locked during a refresh gets nothing, and
  the token answered is the one the account holds then: a disconnect or reconnect during the refresh wins.
- The answer holds only `access_token`, `token_type: Bearer` and `expires_in`, the token's actual remaining lifetime,
  with `Cache-Control: no-store`. Neither the key nor the token is logged.
- An unknown or revoked key, an inactive owner or a disconnected Google account is answered `400 invalid_grant` with an
  explanation google-auth shows the user. A failing module is answered `503 temporarily_unavailable`; google-auth
  retries, so the exchange makes a single attempt per request.
- A token already handed out stays usable until it expires or Google revokes it.

### The Google grant

The refresh token never leaves the user module. User responses, events and the gateway's refresh answer carry only
`accessToken`, `accessTokenExpiryDate` and `projectId`. The gateway's user cache and the `sepal-user` header keep only
those fields as well, including for cache entries written before, and for answers from a user module that still sends
the refresh token. `/api/user/google/refresh-access-token` is internal to the modules; the gateway answers it with 404.

A refresh writes its outcome only onto the grant it started from, compared by refresh token, access token and expiry.
When the grant changed meanwhile, the outcome is discarded and the current grant is used: a disconnect stays
disconnected, a reconnect or a competing refresh keeps its token, and a late rejection clears nothing. A disconnect
clears only the grant it revoked. Selecting a project changes the project alone, and only of a connected account. The
gateway likewise merges a refresh answer into its cache only onto the grant the refresh started from, and its startup
scan removes refresh tokens left in cached entries. The user module alone revokes a grant Google
rejected. [Google grant](../../modules/user/src/googleService.js) · [Repository](../../modules/user/src/userRepository.js)

### Project and personal credentials

The default project is the one selected when the sandbox started; a user who changes it starts a new sandbox to apply
it. With no project, `ee.Initialize()` fails with Earth Engine's "no project found" error. A sandbox works for
everything else while Google is disconnected; a token request then explains how to connect.

Stock Earth Engine prefers a personal `ee.Authenticate()` file in `~/.config/earthengine/credentials` (one with a
refresh token) to ADC, and a project set through Earth Engine or gcloud over the one in the ADC file. The managed ADC
file takes precedence over personal gcloud Application Default Credentials for identity, since
`GOOGLE_APPLICATION_CREDENTIALS` wins over gcloud's default file; a user selects their own explicitly by pointing that
variable at it.

## Clients

| Client | Today | With managed credentials |
| --- | --- | --- |
| Terminal, Jupyter, R in a sandbox | SEPAL's fork reads the legacy file | Stock `earthengine-api` in the sandbox image reads ADC |
| App venvs (app-manager) | SEPAL installs the fork in each pip venv | New pip venvs default to stock `earthengine-api` and honor app pins or forks. Existing venvs keep their installed version until rebuilt |
| pysepal 4.2.0 `init_ee()` | Reads the legacy file's project, then `ee.Initialize(project=…)`; does nothing without the file | Needs a release that falls through to `ee.Initialize()`, and drops its pin to the fork in `module_venv.py` |
| ee-client 3.4.0, sandbox | `SepalFileProvider` reads the legacy file; fails closed without it | Needs a release that resolves ADC before the SEPAL file, taking the project from the credentials' `quota_project_id` |
| ee-client 3.4.0, app-launcher apps | `SepalSessionProvider` renews by downloading the legacy file through `/api/user-files/download` with the browser's session cookie | Needs a release that renews from `GET /api/user/current` with the same cookie: the gateway refreshes the token before proxying, and the user module answers `googleTokens` from the database. The cookie keeps the per-user boundary in shared app processes |
| pysepal-api 0.3.x | Does not use Earth Engine credentials | No change |

Stock `earthengine-api` ignores the legacy file, which has no refresh token, so phase 1 works with pysepal 4.2.0 and
ee-client 3.4.0 while the file is still published: pysepal passes the file's project to `ee.Initialize()`, and
ee-client reads the file's token. Phase 2 needs the releases above.

## What apps must change

- Declare `earthengine-api`, directly or through a dependency such as pysepal, in `requirements.txt` or
  `sepal_environment.yml`. Phase 1 supplies a default for pip venvs while apps migrate.
- Initialize Earth Engine with `ee.Initialize()`, or with an explicit project. Code that reads
  `~/.config/earthengine/credentials` itself stops working in phase 2.
- Before phase 2, move to pysepal and ee-client releases that use the managed credentials.

## Rollout

**Phase 1: the new mechanism.** One deploy:
- The user module stops handing out refresh tokens and orders refreshes.
- The gateway serves the exchange. Starting sandboxes with managed credentials requires the new Gateway.
- Sandboxes start with managed credentials and stock Earth Engine.
- App-manager resolves stock `earthengine-api` with the requirements for new pip venvs. Apps can still specify
  an exact version or a fork. Existing venvs keep their installed version until rebuilt.
- The worker's sandbox lookup moves from `/sandbox-public-key` to `/sandbox-user`. A lookup during the User–Worker
  upgrade window can return 404. Worker retries provisioning for pending sessions. Existing sandboxes keep their
  installed SSH keys.

The legacy file is still published and refreshed for pysepal and ee-client. A rebuilt pip app using stock Earth Engine
can fail to initialize in an old sandbox that relies on the legacy file. Restart the sandbox to pick up managed
credentials.

If a rollback removes the gateway exchange, restart managed sandboxes with the previous sandbox image. Shared pip
venvs survive an image rollback. Rebuild any switched venvs that need the former Earth Engine default.

A known limitation lasts until phase 2. Writes of the legacy file are not ordered, so a delayed write can restore a
file holding a grant that was disconnected or replaced meanwhile. Google revocation can fail, and connecting another
Google account does not revoke the previous grant. Clients that read the file can therefore keep using the previous
account's access token until it expires or the file is written again. The token exchange is not affected.

**Phase 2: remove the legacy file**, once pysepal and ee-client releases that use the managed credentials are in the
sandbox image and apps. A pip venv that still has the fork fails without the file: rebuild any venv whose requirements
did not change since phase 1 by removing its `.installed`. Then:

- Remove the file writer (`save-credentials`, `delete-credentials` and their call in `googleService.js`) and the
  worker's `RefreshGoogleTokens` job, which only keeps the file current.
- Remove each user's file when one of their sandboxes is provisioned: the worker asks the user module, which removes
  it in the background, so a slow file system never delays a sandbox. Users who never return keep an expired file.

The removal takes a file only when it is a regular, root-owned file with a single link, holding exactly the legacy JSON
keys, in the root-owned sticky directory SEPAL created. Only root can create such a file, and there the user can neither
replace nor rename it, so it cannot change between the checks and the removal. Personal credentials, symlinks, other
formats, `.lock` and the directories are left alone. Until the file is gone, its ownership also keeps the user from
replacing it with an `ee.Authenticate()` file.

Once files are deleted, rolling back phase 2 also needs the files back: restoring the writer recreates a user's file
only at that user's next refresh.

## Verification

Done:

- Unit and integration tests in the user, gateway, worker and app-manager modules. They cover:
  - grant ordering: late success and late rejection against a disconnect, a reconnect and a competing refresh;
  - the refresh token missing from responses, events and forwarded users, including from pre-upgrade cache entries,
    over HTTP and WebSocket;
  - the exchange's authorization and rechecks;
  - the sandbox lookup with and without a selected Google project;
- A probe in a throwaway container of the sandbox image, with stock `earthengine-api` 1.6.14, google-auth 2.63.1 and
  stand-ins for the exchange and the Earth Engine API:
  - The credentials file is unreadable to other users.
  - A no-argument `ee.Initialize()` works in a Jupyter-style `sudo -iu` launch and in an SSH login, with the legacy
    file present.
  - The exchange gets the key as a form-encoded refresh-token grant.
  - Earth Engine gets the Bearer token and the project from the file.
  - One process kept computing across token refreshes.
  - `invalid_grant` shows the exchange's explanation.
  - With no project in the file, `ee.Initialize()` reports that no project was found.

Before release, verify live on the test server:

- A terminal, Jupyter kernel, sandbox app and app-launcher app each run `ee.Initialize()` and a small real computation,
  again after access-token expiry, plus a read-only Drive call. Rebuild a pip venv for an app that relies on the
  default and confirm that its published kernel uses stock Earth Engine.
- A sandbox with no linked account starts and explains the missing account when a token is requested. A closed session
  and a locked or disconnected account get no further token. Disconnect and reconnect during a refresh.
- A personal Earth Engine login and its project take precedence. A changed project applies in a fresh sandbox.
- After the deploy, the user service and gateway both run the new version, and the gateway logged its completed cache
  scan (`Normalized user cache`). Its startup continues if the scan fails, leaving refresh tokens in old entries, and
  a user service from before the deploy still hands them out.
- For phase 2, the same checks with the legacy file absent, and the removal on the deployed home mount.
