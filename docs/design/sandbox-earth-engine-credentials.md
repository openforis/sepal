# Sandbox Earth Engine credentials

Phase 1 uses shared Application Default Credentials (ADC) and keeps the legacy credential file. Live cutover
verification is required before enabling the new Worker and sandbox image. Phase 2 waits for releases of pysepal
and ee-client.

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

Phase 1 continues to publish the access token and project in `~/.config/earthengine/credentials` for existing clients.
See [Rollout](#rollout) for phase 2.

## How it works

1. Worker requests the SSH key and shared ADC through the internal `/sandbox-user` provisioning handshake. User
   confirms publication before Worker starts a sandbox. The same handshake bootstraps existing accounts on demand.
2. Sandbox startup writes its session key to `/var/run/sepal-api-key` with mode 0600 and points
   `GOOGLE_APPLICATION_CREDENTIALS` at `~/.config/sepal/google-credentials.json`. The existing account home mount
   exposes atomic replacements to all of the account's sandboxes. SSH and Jupyter inherit the path through
   `pam_env`; R reads it through `Renviron.site`.
3. Stock Python clients use that ADC. When they need a token, they read the local key and exchange it through SEPAL's
   Gateway. Earth Engine and Drive API requests then go directly from the sandbox to Google.

| ADC field | Value |
| --- | --- |
| `type` | `external_account` |
| `audience` | `urn:sepal:sandbox` |
| `subject_token_type` | `urn:sepal:params:oauth:token-type:sandbox-session-key` |
| `token_url` | `https://$SEPAL_HOST/api/google/token` |
| `credential_source.file` | `/var/run/sepal-api-key` |
| `quota_project_id` | The current Google project, when set |

### Publication and storage

User saves Google account changes, then writes both credentials files from the saved account. Each successful
access-token refresh also writes both files, so it can repair a missed update for a connected account. A failed ADC
write is logged. Linking still redirects and disconnect still succeeds after the account change is saved. An
explicit project change reports “Sandbox update delayed” and tells Gateway to reload the saved change.
Clearing or disconnecting omits `quota_project_id`. Sandbox provisioning republishes from the database, including
for disconnected accounts.

The writer uses the UID, GID and home name from the account record. It rejects symlinked destination components,
confines itself to the account home and drops to the account UID before accessing the destination. It writes a file
with mode 0444 and replaces it atomically from the same directory. The account owner can intentionally replace the
file through the writable directory. A root-controlled per-account lock and revision watermark on the User host's
local SSH-home volume (`/home/.sepal-google-adc`) prevent late writes from replacing newer revisions. Writes run
outside database transactions. Keep the volume with User when recreating the module. This assumes the current
single User host. After a point-in-time database restore, reconcile the watermark with the restored database before
enabling shared ADC.

### Google token exchange

`POST /api/google/token` serves the OAuth token-exchange grant for sandbox session keys. Gateway checks the audience
and token types. Requested scopes cannot expand the existing Google grant. Worker determines the key owner independently
of caller identity fields, headers, and cookies.

- Gateway requires an active owner and rechecks the key and owner after asking User to refresh. A close, lock or
  disconnect during refresh can prevent issuance. A closed sandbox's key is revoked independently of other sessions.
- The exchange returns the token's actual remaining lifetime and `issued_token_type`, with `Cache-Control: no-store`.
  An unknown or revoked key or disconnected account returns `400 invalid_grant`.
  Unavailable modules return `503 temporarily_unavailable`.
- Internal User provisioning and refresh routes and Worker key lookup stay outside Gateway's public proxy. A token
  already issued may remain usable until expiry or Google revocation.
- AWS worker sandboxes use a separate Docker host from the internal services. The shared-daemon development
  setup uses a trusted network for sandboxes and services. Use the AWS topology to verify sandbox network isolation.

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

After a project switch, the next `ee.Initialize()` in the same sandbox reads the updated file. Code that already
initialized Earth Engine can call `ee.Initialize()` again. With no project, `ee.Initialize()` fails with Earth Engine's
"no project found" error. A sandbox works for everything else while Google is disconnected; a token request then explains
how to connect.

Stock Earth Engine prefers a personal `ee.Authenticate()` file in `~/.config/earthengine/credentials` (one with a
refresh token) to ADC, and a project set through Earth Engine or gcloud over the one in the ADC file. The managed ADC
file takes precedence over personal gcloud Application Default Credentials for identity, since
`GOOGLE_APPLICATION_CREDENTIALS` wins over gcloud's default file; a user selects their own explicitly by pointing that
variable at it.

## Clients

| Client | Today | With managed credentials |
| --- | --- | --- |
| Python in a terminal, Jupyter, or R via Python | SEPAL's fork reads the legacy file | Stock `earthengine-api` in the sandbox image reads ADC |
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

**Phase 1.** Prepare the matching Worker AMI with the shared-ADC sandbox image before the AWS deployment. AMI
preparation alone does not start sandboxes. The AWS deploy script requires the AMI up front, and Worker launches
the image selected by `WORKER_AMI_VERSION`.

1. Stage Gateway with token exchange and User with the publisher before enabling the new Worker or
   launching sandboxes with the new AMI. If using the standard AWS module order, stage Gateway separately before
   Worker is allowed to launch the new image. Sandboxes using the per-sandbox ADC can no longer exchange their
   keys once Gateway is updated. Clients with cached Google tokens can continue until they need a fresh token.
2. Pair the new Worker with its matching AMI. Run the cutover checks below before general rollout. Once the deploy
   is complete, users can stop and start their sandboxes to get shared ADC and restore Google access.
3. Keep the legacy file writer and refresh jobs enabled. Newly created pip venvs use stock Earth Engine by default;
   existing venvs keep their installed release until rebuilt. Check that the legacy file still refreshes after staging.

For rollback to the per-sandbox ADC build, switch Gateway, User, and Worker with its matching AMI back as one rollout.
Users of sandboxes launched with shared ADC can stop and start them after rollback to restore Google access.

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

Automated coverage includes browser redirect and disconnect during an ADC write failure, repair on token refresh,
Gateway cache reload after a project warning, revision ordering, and writer UID and symlink confinement. Gateway
tests cover the token exchange, rejection of the retired grant, Worker key ownership, and revocation during refresh.

The local smoke test built the User image and ran its packaged publisher against a shared bind mount used by two
disposable sandbox containers. It exercised the real Gateway route with offline Google and session fixtures. Stock
Python Earth Engine 1.7.56, Python Drive, and R through reticulate 1.47.0 read the shared ADC. The probes covered a
project change in the same Python process, clearing, an explicit project, distinct session keys, revocation of one
key, and disconnect. The packaged pysepal 4.2.0 and ee-client 3.4.0 sandbox file provider read the legacy credentials
before and after User refreshed the token. That refresh also repaired a failed ADC write.

### Required live cutover checks

- Launch two real sandboxes for the same account, preferably on different workers. Verify that stock Python Earth Engine
  and Python Drive in both pick up the same project change and subsequent clearing after reopening credentials.
  Verify mode 0444 on the shared ADC and distinct
  mode 0600 session keys without printing tokens or keys. Confirm the live home's permissions permit the User writer
  and prevent cross-account access. Check that internal User and Worker endpoints are unreachable from the sandbox.
- Close one sandbox and confirm its next exchange fails and the other sandbox can still exchange. Disconnect the
  Google account and verify that neither key can obtain a fresh token. Check the legacy file is still published and
  refreshed for pysepal and ee-client.
- Run a real computation with stock Python Earth Engine and a read-only call with the Python Drive client through
  Gateway. Use one representative sandbox R app that calls Python Earth Engine. Include a fresh read from an open
  notebook after a project switch and verify an explicit `ee.Initialize(project=...)` still works. Native R auth,
  Node Earth Engine and gcloud are outside the verified client scope.
- Simulate a temporary publication failure on staging. Confirm User reports it, Gateway sees the saved change,
  the next successful token refresh rewrites ADC, and provisioning waits for publication. Verify the exchange and
  matching Worker/AMI pair across the staged rollout and rollback.

Phase 2 repeats the client checks with the legacy file absent and verifies removal on the deployed home mount.
