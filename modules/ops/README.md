# Ops builds, registry cleanup and security reports

Manage Jenkins access in the `Operations-Jenkins` security group in AWS. Add inbound TCP 8443 rules for
approved public IP addresses or office and VPN ranges. Update those rules in AWS when an address changes.
Ansible creates and attaches the group and preserves its inbound rules. A new group starts with no inbound access.

For the first rollout, run `hosting-services/aws/operations/provision.yml` with `--tags ops-ingress` using the
usual Ops AWS region, credentials and `local_ip_address`. This removes public TCP 8443 from `Operations`
and attaches `Operations-Jenkins` without restarting Jenkins. Add the approved rules to restore browser
access. Registry HTTPS on port 443 continues to use registry credentials.

`Sepal-cleanup` runs on Saturdays around 01:00 UTC and can be started manually. It runs the Python
scripts baked into the Jenkins image, even when its `master` checkout predates them. `DRY_RUN` defaults
to true. Its plan and results are saved as `build-logs/registry-cleanup.log` in the build artifacts.

It protects the two latest **distinct** deployed builds of prod and test and the three latest builds
of each build job, including hotfix and weekly jobs. Expected images come from each build's own commit
(the existing build script's push list, or `deps.json` when it declares `ci: push`). Wholly absent builds
protect nothing; a partly present protected build blocks deletion. Both environments must have two
complete deployed builds before deletion is allowed. Shared manifests and every child of a protected
image index are retained. Only the `openforis/` namespace is cleaned.

Builds, cleanup and startup recovery share a lock in the Jenkins volume. Cleanup publishes the remote
Git tag `maintenance/registry-cleanup` before checking for active image consumers. Updated `bin/deploy`
creates a `deploying/<environment>/<UTC timestamp>/<build>/<nonce>` tag before deployment, rollout, provisioning
or an explicit worker AMI build. Each side writes its marker before checking the other's. Failed Git
reads or writes stop the operation. Each attempt owns its marker. Current launchers handle production
confirmation and image waits before acquiring protection, then check the images again under protection
when `--wait` was used. The ordinary deployment checks images once.

Cleanup skips while any `deploying/` marker is less than 14 days old or has an unreadable timestamp.
Dry runs list expired markers and show whether normal retention covers their builds. An eligible apply
removes those exact remote refs, checking they still point to the objects it inspected. The same rule
applies to legacy markers without a nonce. After expiry, a partially deployed build outside normal
retention can lose its images. When applying a valid plan cleanup deletes unprotected
manifests, stops the registry, runs garbage collection in its own `registry-gc` container, then removes
that container and restarts the registry. It never uses `--delete-untagged`. Unprotected children are
deleted before their parent index, so an interrupted deletion can be finished on the next run.
Stale tags of retained shared manifests are removed by tag, without deleting their image.
See [Distribution's garbage-collection guidance](https://distribution.github.io/distribution/about/garbage-collection/).

Pulls and pushes are unavailable during garbage collection; running SEPAL services keep running.
Cancellation restores the registry. A killed job is repaired at Jenkins startup or before the next
build or cleanup. Recovery confirms GC is gone and the registry answers `/v2/` before removing the
cleanup marker. Recovery also runs for older hotfix build scripts.

Deployments run from the selected build's sources. For current launchers the guard records a successful
test or production deployment and releases its marker in one atomic Git push. Public publishing follows
that step. If publishing fails, retry the printed `bin/publish` command. After an ambiguous Git reply,
the guard checks the exact deployment record and marker. Older pinned scripts still report deployment
and publishing together. The outer launcher bounds their protected invocation to one day using GNU
`timeout`. Failed or interrupted attempts leave their marker until expiry, or until a recorded deployment to the same
environment releases every marker started before it. That release is best effort: if it fails, the deployment
still succeeds and the markers remain. Successful provisioning
and worker AMI builds release theirs without recording a deployment. Use `bin/deploy` for these operations.

## Unchanged module images

Every build builds and pushes every image. Images carry no build number, commit or timestamp, so a module whose
sources are unchanged builds, from the cache, an image identical to the previous one. Deployments run each image by
the digest of its build tag (`hosting-services/aws/sepal/images.py`), so they leave the containers of unchanged
images running. At the end, a build lists the images identical to those of its job's previous build. Clean builds
rebuild on the latest base images, so their images all change.

The deployed build number and commit live outside the images and the env file: each deploy writes them to
`/var/lib/sepal/release/release.json` just before running the gui, which serves that folder as `/release.json` for
its footer.

A deploy prepares every host at once, without touching a running container, and only then recreates containers, on
every host at once, then the gui on its own (`deploy-run-gui.yml`). When the gui starts, the gateway tells browsers
running another gui to reload, and their reload must find every other module back. A failed prepare leaves the
deployed release running, and a failed run leaves the deployed gui running.

Provisioning creates the shared security groups, then every instance, and a worker AMI when none matches the build, at
once, then the EFS security group and mounts. Each step (`step`, `job`, `run` in `hosting-services/aws/sepal/common.sh`)
runs its jobs with GNU parallel; a failed job lets the others end before the script stops. `bin/deploy --sequential` runs one
job at a time instead, stopping at the first failure, for output that reads in order.

## Build tests

The regular `Sepal`, `Sepal-test` and `Sepal-hotfix` jobs run tests by default and share the passing history in
`$JENKINS_HOME/sepal-test-passes.sqlite`. A suite can reuse any previous pass with the same test and service
image IDs and effective runtime configuration. The first build with a new fingerprint runs that suite.
Each pass is saved immediately, so it remains reusable if a later step fails. A failed suite invalidates any
pass for its exact fingerprint and blocks image publishing. `SKIP_TESTS=true` explicitly bypasses the gate and
adds no passes.

Node and Vitest size their pools from the CPUs available to the test container, reserving one CPU when
possible. On two-CPU hosts the GUI keeps two workers.

The ops image seeds these job defaults at Jenkins startup. Redeploy it to update existing jobs, then
check a regular `Sepal-test` build for the suite results and the passing gate before publishing.

## Build console and logs

Build scripts from the checked-out branch provide the console feedback; changing them needs a push, not an ops
redeploy. The deployed Jenkins image supplies the colour and collapsing-section plugins and artifact archiving.
The console names sandbox installers, cache reuse, completion times and the current substep during GPU and R
setup. Package-load checks report counts periodically. Quiet substeps still report elapsed time, and clipped
BuildKit output produces a warning. Command exit status determines success; compiler and test output stays in
the diagnostic log, with a bounded excerpt shown on failure.

R installation omits R's interpreter banners, echoed R expressions and Make's echoed commands. The installer
section banners remain consistent with other installers for dev-env builds. Package progress, compiler warnings
and errors remain in the diagnostic log; R's blanket `quiet=TRUE` is not used.
The ops Docker daemon disables BuildKit's per-step size and rate limits so output reaches that log intact.
This setting is installed as `/etc/systemd/system/docker.service.d/buildkit-logs.conf` and requires an ops
redeploy and Docker restart, with no build running. Changing the installer itself only requires a push.
After deployment, `systemctl show docker --property=Environment` must include both
`BUILDKIT_STEP_LOG_MAX_SIZE=-1` and `BUILDKIT_STEP_LOG_MAX_SPEED=-1`.
`docker exec jenkins docker buildx inspect` should report `Driver: docker`; a separately configured
`docker-container` builder would need those variables on its own BuildKit daemon instead.

Each operation prints a `Live log:` link before it starts, outside collapsed sections, after creating its log
without truncating earlier diagnostics. The link serves the workspace's `build-logs/<build-number>/` file;
the `Full log:` line closing a section points to the same live file, as do test-service log links. Outside Jenkins,
links are workspace-relative paths. The next build removes these files instead of reusing their paths, so an old
link cannot show a later build's output. Jenkins's Artifacts section provides the archived logs after build
completion, including failure and cancellation. The latest 20 builds retain their artifacts.

Console checks: `python3 -m unittest discover -s ci/test -p '*_test.py'`. The Docker integration check uses only
its own disposable daemon: `bash ci/test/test-images.test.sh <jenkins-image>`.

## Rollout

1. Review and deploy the ops image. Do not repeat the one-time registry reset.
2. Before any apply, update **every** checkout used to launch deployments and AMI builds. Finish or
   stop invocations started with the old outer launcher, including ones still waiting for confirmation
   or images. The updated outer launcher can protect older pinned scripts. OS-upgrade preparation and
   switch invoke deployment directly; keep destructive cleanup disabled during those workflows.
3. Run `Sepal-cleanup` with `DRY_RUN` checked. Check the retained builds and proposed deletions in its
   artifact. Observe scheduled dry runs before enabling deletion.
4. Only then clear `DRY_RUN` for a manual run. Missing deployment history or incomplete protected
   images still forces a dry run. Check retained images still pull and check disk usage afterwards.
   Scheduled runs stay dry until the job's seeded default is explicitly changed and ops redeployed.

To release a marker before expiry, verify the attempt has ended and the builds on the affected hosts
are retained before removing its exact ref. Scheduled dry runs leave expired refs for the next apply.
For a stale cleanup marker, run `Sepal-cleanup` in dry-run mode;
its recovery restores the registry before clearing the marker. If recovery fails, leave the marker
and inspect the job log. Never start the registry while GC is running.

Checks: `python3 -m unittest discover -s modules/ops/test -p '*_test.py'` and
`bash modules/ops/test/sepal-build.test.sh`. The Docker integration check uses a private disposable
Docker daemon: `bash modules/ops/test/registry-cleanup.test.sh <jenkins-image>`. No test should target
the ops registry or a shared Git remote. Deployment launchers require Python 3.9 or newer.

## Weekly clean build

`Sepal-weekly` builds `dev` on Saturdays around 02:00 UTC with `sepal-build "${BUILD_NUMBER}-weekly" --clean`
and tags `build-<number>-weekly` only when it succeeds. It goes through the same launcher, lock and registry
recovery as other builds, so it waits for a running build or cleanup. It is seeded **disabled**, and Jenkins
restores the seeded job configuration whenever it starts: enabling it in the UI does not last.

A clean build (`build-and-push-images.sh <version> --clean`):

- Builds every image with `--no-cache`, and with `--pull` except r-proxy, app-manager and sandbox, which build on
  the local `openforis/sandbox-base`. Production and test targets build together so they share the same fresh
  layers; modules and their suites still run one at a time. Check images also build without cache.
  `--no-cache` bypasses the BuildKit cache without emptying it.
- Runs every test suite and saves each pass. `SKIP_TESTS`, cleared for this job, still skips them.
  Completed passes from a failed or cancelled build remain reusable.
- Restarts r-proxy and r-proxy-redis and waits until both are healthy. A failure stops the build before it
  pushes anything. The R package cache and build queue persist, so the rebuilt sandbox installs available
  compatible binaries and compiles packages on cache misses.

The next build restarts r-proxy if a cancellation interrupted its restart. Shared launcher recovery still removes
an owned `sepal-r-cache-reset` container left by a legacy build before starting another build. An unowned container
with that name or a removal failure blocks recovery.

To activate it, once registry cleanup is accepted and the tests are fast and reliable enough:

1. Set `<disabled>false</disabled>` in `config/jobs/Sepal-weekly/config.xml`, and the expectation in
   `test/jobs_test.py`. Keep `SKIP_TESTS` cleared.
2. Review and deploy the ops image.
3. Start the first build by hand, outside working hours, and check its duration, its test results, the
   `build-<number>-weekly` tag and that r-proxy serves the sandbox build.

Checks: `python3 -m unittest discover -s modules/ops/test -p '*_test.py'` and, with a private disposable Docker
daemon, `bash ci/test/test-images.test.sh <jenkins-image>`.

## Nightly security report

`Sepal-security` is seeded enabled and runs nightly around 20:00 UTC. It reads private origin and registry
manifests. Its Jenkins workspace, its own area of the Jenkins volume, and its archived artifacts are the only
persistent writes. It uses no build or deployment launcher.

- Production and test each use the two most recent distinct builds from their `deployed/` records. The scan
  reads each build's image list and application lockfiles from the recorded commit. The previous deployments
  provide some coverage for older tasks still running.
- Candidates are the newest ordinary production and test builds in their respective successful `build-*` tag
  series. Candidate clearance in the detailed report applies to the complete image set. `master` and `dev` supply
  additional lockfile coverage. Each commit's published image list determines which application and library
  locks are in scope. Identical lockfile and manifest pairs share one audit per run.
- Historical zero-byte app-launcher shared locks use the Trivy image scan when it includes the installed shared
  npm inventory. Deployments use their own image digest. Branch tips require a scanned image built from the same
  commit. The summary identifies image-backed coverage and points to its findings.
- The job's `--redis` setting tracks the upstream Compose image series (`redis:6`). Release records carry no
  Redis digest, so this scan describes upstream Redis rather than an image verified on a deployed host.
- The job forces a Trivy vulnerability database refresh and requires `UpdatedAt` within the past 48 hours,
  allowing five minutes of clock skew. It holds the database constant during the run, keeps Trivy package
  analysis under `$JENKINS_HOME/sepal-security/trivy`, and requests a fresh npm audit on each audited lockfile.
- Release discovery and scanning share a 45-minute budget. The job still writes artifacts if it runs out of
  time, retaining completed scan results and marking unfinished targets incomplete.

Open `build-logs/security/summary.txt` for coverage errors, shared image findings and up to 20 package groups
to investigate in current production. Each row gives the installed version, advisory counts and fix versions
reported for the affected images or lockfiles. Critical groups come first, with reported fixes first within
each severity. An unavailable fix version means the scanner did not supply one. The report groups a package
across images only when the scan attributes it to the same image layer.

`findings.txt.gz` starts with all current production package groups, then lists individual advisories and
candidate comparisons across scanned targets. `report.json` includes the current production package groups
with advisory IDs and affected locations for automated review. It also maps targets to commits, image digests,
lockfiles, finding counts, timings and raw output in `scans/`. Each target
establishes its own baseline on its first complete run. Later complete results replace that target's baseline
in `$JENKINS_HOME/sepal-security/last-complete.json`. Vulnerabilities alone leave the job successful. Incomplete
coverage fails it and remains visible in artifacts, while retaining the last complete baseline for each
affected target. The console's new-critical alert covers current production. Previous deployments remain
in the detailed report. Dependabot continues in parallel.
