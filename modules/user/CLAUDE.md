# User

Owns accounts, password hashes, SSH public keys, Google credentials and POSIX identities in the `user`
Postgres database (`sepal_user` and `ssh_key` tables). The Java user service and LDAP are no longer runtime dependencies.

## POSIX identity

`uid` and `gid` are stored independently of the account ID. Migrated users retain their LDAP-assigned
values, which can differ from each other and from `id`; existing files depend on those values.
New users get `uid = gid = id`. The LDAP migration advanced the identity sequence beyond existing uid/gid values
before this allocation rule was used. The local OS group `sepal` (gid 9999) is separate from per-user groups.
Identity repair fills each missing field from `id` independently and preserves every populated UID/GID.

## Home mount

Deployed `/sepal/home` uses the host's separate `nosymfollow` bind view. Startup verifies its effective
mount options in `/proc/self/mountinfo` before database initialization or provisioning, and exits if
protection is absent or cannot be verified. Only explicit `DEPLOY_ENVIRONMENT=DEV` skips that check and
retains the normal mount. Managed directory paths must be real directories;
credential deletion refuses symlinks instead of reporting success.

## Google credentials

The Google refresh token never leaves this module: responses, events and the refresh answer carry only
`accessToken`, `accessTokenExpiryDate` and `projectId` (`toPublicGoogleTokens`). A refresh writes onto the grant it
started from only (`updateGoogleTokensIfUnchanged`, compared by refresh token, access token and expiry); when the grant
changed meanwhile, the current one is used. A disconnect clears only the grant it revoked, so a reconnect made while
Google revokes survives. A project update changes the project alone, of a connected account only.
`/sandbox-user` serves the worker the SSH public key and ensures that shared Google ADC has been published for
requests with `sharedGoogleAdc=true`. Google account changes and token refreshes publish ADC alongside the legacy
credentials. A refresh can repair a missed publication. See
[sandbox Earth Engine credentials](../../docs/design/sandbox-earth-engine-credentials.md).

## Account management

Sensitive account routes use `requireAccountManagement` from the shared `currentUser` guards (re-exported by
`src/currentUser.js`). The gateway grants the request-local `account_management` role to browser-session and
username/password authentication, never workload API keys. It is not a stored user role. Password and profile
changes, privacy consent, SSH-key listing/addition/removal, Google linking/disconnection and project selection
require it. An administrator role alone does not bypass this guard. Ordinary profile reads and Google
access-token refresh remain authenticated operations without this permission.

For live deployments that introduce a new request permission, Gateway must supply it before User starts requiring
it to avoid a temporary 403 on legitimate account changes. Update the existing Gateway first when uninterrupted
account management is required; normal module startup order remains backend-first. A stopped installation can
start both new versions before accepting traffic.

## Login throttling

`/authenticate` (gateway) and `/auth/password` (ssh-gateway) share one in-memory `LoginThrottle`. Per 15 minutes
it allows `MAX_USERNAME_FAILURES` failed logins of a username from one `clientIp` (the address the caller sends), and
`MAX_CLIENT_FAILURES` from one `clientIp` whatever the username. A limit that is unset, `false` or below 1 is
disabled, so logins are unlimited by default. Never per username alone, which would let anyone lock a user out. A
throttled login is answered 429 before its password is verified, even when the password is right. Counts reset when
the module restarts.

## Reset links

Token lookup and password reset both require a byte-exact token, including case and trailing spaces,
regardless of the database collation. Validation must not accept a token that the reset would reject.

## Database migrations

`migrations/001.do.schema.sql` creates the complete Postgres schema.
Usernames and emails are `citext`, so comparisons and unique indexes ignore case. `system_user` is a reserved
word in Postgres and must be quoted in SQL. `002.do.system-users.sql` starts a fresh database's identities at 10000,
the first uid NSS serves, and seeds the `sepaladmin` and `admin` rows that `src/bootstrap.js` gives credentials and
a home; an imported database already holds both, so it leaves them as they are.
See [database migrations](../../docs/database-migrations.md) for startup.

## User-list subscriptions

The WebSocket protocol retains the latest administrator flag and revision per user for the gateway
connection. Local `userChanged$` publications and newer subscription snapshots update that authority;
a demotion removes all of the user's subscriptions before another profile is forwarded. Older or
unversioned snapshots cannot override a known newer role. Tab closure preserves this knowledge;
connection teardown clears it. Promotion permits a fresh subscription without resurrecting removed ones.
