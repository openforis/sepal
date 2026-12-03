# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

SEPAL (System for Earth Observation Data Access, Processing and Analysis for Land Monitoring) is a cloud computing platform for geographical data processing, built by FAO and Norway. It enables users to process large geospatial datasets without local high-performance infrastructure.

## Architecture

SEPAL is a distributed microservices system where each module runs as an independent Docker container, orchestrated via Docker Compose over a shared `sepal` Docker network.

When introducing or restructuring workflows, follow [Code design](docs/code-design.md).

Recipe developer notes live in [docs/recipes](docs/recipes/README.md). Shared recipe architecture and proposals
live in [docs/design/recipes](docs/design/recipes/data-sources.md). Document current behavior or future design,
not implementation history; recipe-specific issues are deferred unless explicitly scheduled.

### Module Types

**Node.js modules** (most services use Koa + RxJS):
- `gui` - React 19 frontend with Redux, React Router, react-intl (Vite build, Vitest tests)
- `gateway` - HTTP gateway/proxy (uses Express, not Koa; Redis for sessions); also proxies user sandboxes (`/api/sandbox/*`)
- `gee` - Google Earth Engine integration
- `user` - User management, authentication and credentials
- `worker` - Worker instances and sandbox sessions
- `task-manager` - Runs each export task in its own detached container on the main host
- `task` - One-shot task runner image, started by task-manager per task
- `app-manager` / `app-launcher` - Application management
- `email`, `terminal`, `user-assets`, `user-files`, `storage`, `ssh-gateway`, `scene`, `ceo-gateway`, `r-proxy`, `message`, `recipe`, `budget`

**Infrastructure modules** (Docker-only, no application code):
- `caddy`, `postgres` (with `pgadmin`), `backup`, `rabbitmq`, `prometheus`, `logger`

**Build-only modules** (images only, not runnable services):
- `sandbox-base`, `sandbox` - User sandbox images (`app-manager` and `r-proxy` also build on `sandbox-base`, so the binaries they build for sandboxes match its libraries)

### Shared Libraries

- `lib/js/shared` - Core Node.js library used by most Node modules. Provides HTTP server/client (`httpServer.js`, `httpClient.js`), message queue (`messageQueue.js` via amqplib), database (`db/` via pg), logging (`log.js` via log4js), metrics (`metrics.js` via prom-client), RxJS utilities, and service base class (`service.js`).
- `lib/js/ee` - Google Earth Engine JavaScript wrapper used by `gee`, including its task endpoints
- `lib/python/shared` - Shared Python utilities

The Node.js libraries carry no lockfile of their own: each module locks the dependencies of the libraries it installs in
`modules/<module>/lib/<library>/package-lock.json`, which its image, its dev container and CI install from.

**Import mechanism:** The shared library is accessed via Node.js import maps (`#sepal/*`). In the shared lib's own `package.json`: `"#sepal/*": "./src/*.js"`. In consuming modules, it's linked as a dependency (`"sepal": "../../lib/js/shared"`) and mapped as `"#sepal/*": "sepal/src/*.js"`. Code imports look like `import {something} from '#sepal/httpServer'`.

### Inter-Service Communication

- **RabbitMQ** `sepal.topic` exchange for async events (user lifecycle, file operations, worker sessions, email, storage metrics). See `RABBITMQ.md` for message format details.
- **HTTP** for synchronous calls. Internal services can call one another directly; browser, sandbox and task traffic enters through the gateway.

### Key Infrastructure

- **Caddy** - HTTPS entry point (ports 80/443) with automatic ACME certificate management; reverse-proxies to `gateway` (for `/api/*`, `/privacy-policy`) and `gui` (everything else)
- **nginx** - HTTP reverse proxy within containers
- **Postgres** - Primary database (Postgrator migrations per Node module)
- **AWS EC2** - Dynamic worker instances for user sandboxes with per-user budget tracking

## Development Environment

Development runs inside a Docker container (Debian Trixie-slim based). Runtime version: Node.js 26.x. The `sepal` CLI manages all modules.

### Starting the Dev Environment

```bash
bin/dev-env start                    # Start dev-env container (config from ~/.sepal)
bin/dev-env start -c /path/to/config # Use custom config directory
bin/dev-env stop                     # Stop dev-env
```

### SEPAL CLI (inside dev-env container)

```bash
sepal status                         # Show all module statuses
sepal status <module>                # Show specific module status
sepal status -d                      # Show with dependencies
sepal build <module>                 # Build module Docker image
sepal build <module> --nc            # Build without cache
sepal build <module> -r              # Build recursively (with deps)
sepal start <module>                 # Start module
sepal start <module> -f              # Start with full log follow
sepal stop <module>                  # Stop module
sepal restart <module>               # Restart module
sepal buildrestart <module>          # Build and restart
sepal logs <module> -r               # Recent logs with follow
sepal shell <module>                 # Shell into module container
sepal npm-install <module>           # Install npm dependencies
sepal npm-test <module>              # Run interactive tests
sepal eslint <module>                # Run ESLint
sepal eslint <module> -f             # Run ESLint with autofix
```

Module groups can be used with `:` prefix: `:default`, `:node`, `:process`, `:apps`.

### Module Dependencies

Module dependencies are defined in `dev-env/config/deps.json`. Each module specifies:
- `lib` - Shared library dependencies (`shared`, `ee`)
- `build` - Build-time dependencies on other module images
- `run` - Runtime dependencies (started automatically)

## Build Commands

### Node.js Modules

```bash
# From within a module directory:
npm install
npm test                             # Run tests (Node test runner; Vitest in the GUI)
npm run testWatch                    # Watch mode (shared lib)

# GUI-specific:
cd modules/gui
npm run build                        # Production build (Vite)
npm run lint                         # ESLint
npm start                            # Dev server (Vite)
npm test                             # Vitest
```

### Shared Library Tests

```bash
cd lib/js/shared
npm test                             # Node test runner
npm run testWatch                    # Node test runner watch mode
```

## Testing

Test boundaries and collaborator choices: [Code design](docs/code-design.md#test-boundaries).

- Write behavioral tests against stable public seams. Every test must distinguish a meaningful regression through observable outcomes, not private calls, implementation structure, or assertions that merely verify the harness.
- Test responsibilities and contracts, not files. Move tests with an extracted responsibility and remove redundant coverage.
- Keep each test readable as Given/When/Then with minimal mechanics. Keep the operation under test explicit in the test body; helpers may arrange incidental preconditions, but must not hide the When or scenario-defining setup.
- Use builders for minimal valid defaults and common relationships. Override a field only when its value creates the scenario or is itself part of the expected contract. Reuse built values in actions and assertions, and capture generated values from operation results instead of repeating arbitrary literals.
- Assert ordering required by the contract, not a transcript of implementation steps. Meaningful commands to injected adapters are valid observations; incidental internal calls are not.
- Use `*.integration.test.js` only when exercising an adapter through its real protocol or infrastructure, such as HTTP or Postgres; tests over fakes remain `*.test.js`.
- Use coverage as a diagnostic signal for code or branches that did not execute as expected, never as a percentage target. Do not add fragile, redundant, or unreadable tests merely to increase coverage.
- Run the affected test files and relevant boundary tests while working (`sepal npm-test gui -- --run <path>`), and lint only the files you changed.
- Reserve the full GUI suite for the final readiness check before commit, after implementation and review corrections are complete and targeted checks pass. During iteration, use a targeted subset even for shared-component changes; broaden that subset when the affected behavior warrants it. Do not run the full suite after each correction round. Report which targeted tests ran and that the final full run is still pending.
- Validate through `sepal npm-test <module>`. A backend module's `test` script already names every `*.test.js` file, so arguments add to that set rather than narrow it: to run one file, run `node --test <file>` from the module directory in dev-env, with the flags of the module's `test` script.

## Code Style

ESLint config at root `eslint.config.js`:
- 4-space indentation (`SwitchCase: 1`)
- Single quotes, no semicolons
- Unix line endings
- `1tbs` brace style (single-line allowed)
- `no-console` except `info`, `warn`, `error`
- No trailing spaces, no multiple empty lines
- Unused vars prefixed with `_`
- Arrow parens only as-needed
- No spaces inside braces/brackets/parens
- `space-infix-ops`, `space-before-blocks` required

The GUI module (`modules/gui/eslint.config.js`) extends this with React-specific rules and `simple-import-sort` plugin.

Export public functions, classes and constants at their declarations (`export const`, `export function`,
`export class`). Avoid separate export lists for locally declared public members; reserve them for
aliases and re-exports.

Name database values `db` for our callback API object (`withTransaction`, `withConnection`), `dbName`
for a database-name string, and `pool` or `connection` for driver resources. Initialization and migration
APIs take the `Db` suffix (`initDb`, `migrateDb`, `initializeDb`, `migrate<Module>Db`).

## Code Organization

- Use classes for objects exposing several related operations over shared dependencies or state, rather than factories returning an object of locally defined functions. Declare public operations as methods and use private fields for implementation-only dependencies and state. Preserve the receiver when passing methods as callbacks. Keep pure functions and single-callback factories as functions, and plain data as plain objects. Apply this when introducing or restructuring an object, not as a reason for unrelated conversions.
- When writing or substantially reworking a file, put module setup (such as loggers) and small shared constants after imports, then public entry points before private helpers in call order. Keep helper-specific constants near their consumers; large lookup tables may follow the code. Preserve initialization dependencies; do not reorder otherwise clear code just to match this convention.
- In React component files, keep form declarations (`fields`, `constraints`) and props mappings (`mapStateToProps`, `mapRecipeToProps`, etc.) above the exported component. Helper functions used by those declarations belong below the component with the other private helpers; preserve initialization dependencies.
- In React class components, order entry points by execution phase: initialization and pre-render lifecycle methods, render, post-render mount/update methods, interaction handlers, then unmount cleanup. Put supporting methods below those entry points in call order.
- Keep a function at one abstraction level: orchestration should name its steps, while lower-level mechanics belong in the functions it calls.
- In test files, put the behavioral specifications before builders and harness helpers. Group by stable public operation and use names that state the outcome or rule, not vague activity such as "loading a recipe".
- Once tests are green, review changed code, tests and comments. Fix introduced or materially worsened problems; leave unrelated structure alone.

Advisory review signals: cyclomatic complexity above 10; functions above 60 code lines; production files
above 300 code lines; more than four positional parameters or six independent injected collaborators.
Exclude blank and comment-only lines from length measurements. An options object does not reduce the
underlying dependency count. Review newly introduced or worsened hotspots; prefer cohesive
responsibilities and clear ownership over lower numbers. Do not extract arbitrary helpers, split
cohesive components or introduce parameter bags just to satisfy metrics. Justified exceptions are
acceptable: explain them in the review, not accumulating narrative comments. Metrics supplement direct
inspection of async lifetimes, cancellation and coupling.

## Comments

Comment code sparingly — only what the code can't say. A comment must earn its place by stating something invisible in the code itself: a non-obvious why, an invariant, a constraint, a workaround. Never write comments that narrate what the next line does, describe the edit you just made ("added X", "now handles Y"), or talk to the reviewer — the diff and git history carry that, and stale narration misleads the next reader, human or agent. Match the comment density of the surrounding file. This is not a ban: the rare high-value comment is welcome, and durable orientation notes belong in docstrings or the repo's docs, not inline.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org): `type(scope): description`.

- `type` is one of `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`.
- `scope` is optional and names the module or shared library the change belongs to (`worker`, `recipe`,
  `gui`, `db`, `deploy`). Omit it for changes that span the repository.
- `description` is imperative mood, lower case, no trailing period: `fix(worker): stop leaking sessions`.
- Mark a breaking change with `!` after the type or scope (`feat(user)!: drop LDAP support`), and explain
  it in a `BREAKING CHANGE:` footer.

Keep messages simple, not verbose. A short subject line (and at most a brief body when it genuinely adds
context) — don't pad messages with long bullet lists, restated diffs, or boilerplate.

## Service Ports

See [PORTS.txt](PORTS.txt) for container ports and host bindings. Most HTTP services listen on port 80 internally; Compose files determine which ports are published.

## Deployment

Worker sessions authenticate with per-session API keys; see
[modules/worker/CLAUDE.md](modules/worker/CLAUDE.md#session-api-keys).

The worker AMI is built only when its content hash changes: the sandbox image ID, every file in
`hosting-services/aws/sepal/worker-ami/`, and the env values listed in `worker_ami.py`. Anything the AMI
build reads belongs in that directory. Force a rebuild (to pick up newer OS packages or GPU drivers) with
`bin/deploy -s aws/sepal/build-worker-ami.sh -b <build> -c <config>` under a build newer than the current
AMI's (the script refuses the AMI's own build, whose AMI the running worker launches from), then deploy that
build so the worker switches to it. One AMI can serve many builds, so check which one the current
deployment resolves to before deleting old AMIs.

When adding a new deployable module (or renaming an existing one), you MUST update
`modules/ops/script/build-and-push-images.sh` to include `build <module>` and `push <module>`
entries for it. This script builds and pushes all production Docker images; a module missing
from it will not be deployed.

A deployed module's compose `image:` line must use
`${<M>_IMAGE:-${DOCKER_REGISTRY_HOST:-localhost}/openforis/<m>:${SEPAL_VERSION:-latest}}` so the deploy can pin
it by digest, and deploys leave a module whose image is unchanged running. Images must therefore build
identically from unchanged sources: keep build numbers, commits and timestamps out of them. Modules run by
`deploy-run-sepal-apps.yml` or `deploy-run-sepal-storage.yml` must also be listed in the `host_images` of the matching
`deploy-prepare-*.yml`, and `deploy-modules.yml` lists the main host's modules and every other image they run in
`images`; `modules/ops/test/image-pinning.test.sh` checks these.

No container may take more than half its host's memory, or 80% on the storage host, whose only workload is storage:
the deploy writes `CONTAINER_MEMORY_LIMIT` to each host's env file and dev-env sets it the same way. Every compose
service sets `mem_limit: ${CONTAINER_MEMORY_LIMIT:-0}` itself (unset, as in image builds, it means no limit);
app-launcher caps apps with a generated override, and task-manager sets its task containers' limit itself. Worker
instances are exempt: the sandbox is their whole workload. `container_memory_test.py` checks the compose files and
playbooks.

`deploy.sh` first prepares every host at once (`deploy-prepare-*.yml`: packages, configuration, env files, image
pulls), changing no running container, then recreates containers on every host at once (`deploy-run-*.yml`), and
the gui last, on its own (`deploy-run-gui.yml`).

Jenkins tests are temporarily skipped by default while their runtime and reliability are improved. Set
`SKIP_TESTS=false` (clear the job's checkbox) to enable them; skipped builds leave the saved test record unchanged.
Local test commands remain available.

When enabled, it tests each module right after building it, with the suites in `ci/tests.yml` run through
`ci/test-images.sh`, stops at the first failing suite, and pushes only once every suite has passed. A
module with tests gives its Dockerfile a `test` stage, never the last, whose default command runs the
suite and exits, and gets a suite there naming the services it needs; the script builds those services
before the module. A suite that is no module's needs its own `tests run` in the script, or builds fail
for leaving it untested. A suite runs again only when its test image or a service image it uses
changes, so keep build numbers and commits out of test stages. Check changes to this machinery with
`ci/test/test-images.test.sh` and `ci/test/module-test-images.test.sh`.

Ops retention, deployment coordination and recovery: [Ops builds and registry cleanup](modules/ops/README.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution and review policy.
