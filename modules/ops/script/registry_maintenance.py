#!/usr/bin/env python3
"""Coordinate registry maintenance and image consumers on the single ops host."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import shlex
import signal
import subprocess
import sys
import time
from uuid import uuid4
from datetime import datetime, timedelta, timezone
import xml.etree.ElementTree as ET

from registry_cleanup import BUILD, CleanupError, Registry, plan_cleanup

MAINTENANCE = 'maintenance/registry-cleanup'
MARKER_LIFETIME = timedelta(days=14)
GC_LABEL = 'org.openforis.sepal.registry-gc'
R_CACHE_RESET = 'sepal-r-cache-reset'
R_CACHE_RESET_LABEL = 'org.openforis.sepal.r-cache-reset'


class GitTags:
    def __init__(self, repo, timeout=None):
        self.repo = str(repo)
        self.timeout = timeout

    def git(self, *args):
        result = subprocess.run(['git', '-C', self.repo, *args], capture_output=True, text=True, timeout=self.timeout)
        if result.returncode:
            raise CleanupError(f'Git {args[0]} failed: {result.stderr.strip()}')
        return result.stdout.strip()

    def read(self):
        refs = {}
        for line in self.git('ls-remote', '--tags', 'origin').splitlines():
            sha, ref = line.split()
            name = ref.removeprefix('refs/tags/')
            if name.endswith('^{}'):
                # Cleanup leases the tag object it observed. Build and deployment records use commits.
                if not name.startswith('deploying/'):
                    refs[name[:-3]] = sha
            else:
                refs.setdefault(name, sha)
        return refs

    def create(self, name, commit):
        ref = 'refs/tags/' + name
        self.git('push', '--quiet', '--force-with-lease=' + ref + ':', 'origin', commit + ':' + ref)

    def remove(self, name, expected=None):
        ref = 'refs/tags/' + name
        if expected is None:
            found = self.git('ls-remote', '--refs', 'origin', ref)
            if not found:
                return
            expected, _ = found.split()
        self.git('push', '--quiet', '--force-with-lease=' + ref + ':' + expected, 'origin', ':' + ref)

    def expire(self, markers):
        refs = [('refs/tags/' + name, sha) for name, sha in markers.items()]
        self.git('push', '--quiet', '--atomic', *('--force-with-lease=' + ref + ':' + sha for ref, sha in refs),
            'origin', *(':' + ref for ref, _ in refs))

    def record_deployment(self, name, marker, commit):
        record_ref, marker_ref = 'refs/tags/' + name, 'refs/tags/' + marker
        try:
            self.git('push', '--quiet', '--atomic', '--force-with-lease=' + record_ref + ':',
                '--force-with-lease=' + marker_ref + ':' + commit, 'origin', commit + ':' + record_ref, ':' + marker_ref)
        except CleanupError:
            refs = self.read()
            if refs.get(name) != commit or marker in refs:
                raise

    def ensure_commit(self, commit):
        if not re.fullmatch('[0-9a-f]{40}', commit):
            raise CleanupError('Invalid build commit')
        if subprocess.run(['git', '-C', self.repo, 'cat-file', '-e', commit + '^{commit}'],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
            self.git('fetch', '--quiet', '--no-tags', 'origin', commit)

    def repositories(self, commit):
        self.ensure_commit(commit)
        result = subprocess.run(['git', '-C', self.repo, 'show', commit + ':dev-env/config/deps.json'],
            capture_output=True, text=True)
        if not result.returncode:
            try:
                deps = json.loads(result.stdout)
            except ValueError:
                raise CleanupError('Invalid build dependency metadata') from None
            if any('ci' in value for value in deps.values()):
                names = [name for name, value in deps.items() if value.get('ci') == 'push']
            else:
                names = None
        else:
            names = None
        if names is None:
            script = self.git('show', commit + ':modules/ops/script/build-and-push-images.sh')
            names = re.findall(r'^push ([a-z0-9-]+)\s*$', script, re.MULTILINE)
        if not names or any(not re.fullmatch('[a-z0-9-]+', name) for name in names):
            raise CleanupError('Cannot identify the images this build pushed')
        return ['openforis/' + name for name in names]


def protect_run(git, environment, build, record, command, *, wait=False, legacy=False, expected_commit=None):
    if not BUILD.fullmatch(build) or not re.fullmatch('[a-z0-9-]+', environment):
        raise CleanupError('Invalid build or deployment environment')
    commit = git.read().get('build-' + build)
    while commit is None and wait:
        print(f'Waiting for build {build}; checking for its tag again in a minute', flush=True)
        time.sleep(60)
        commit = git.read().get('build-' + build)
    if commit is None:
        raise CleanupError(f'Missing remote build-{build} tag')
    if expected_commit and commit != expected_commit:
        raise CleanupError(f'Remote build-{build} no longer matches the selected sources')
    git.ensure_commit(commit)
    started = datetime.now(timezone.utc)
    marker = f'deploying/{environment}/{started.strftime("%Y%m%dT%H%M%S.%fZ")}/{build}/{uuid4().hex}'
    git.create(marker, commit)
    try:
        refs = git.read()
        if refs.get(marker) != commit:
            raise CleanupError('Cannot confirm deployment protection')
        if MAINTENANCE in refs:
            raise CleanupError('Registry cleanup is active or needs recovery; run Sepal-cleanup in dry-run mode')
    except BaseException:
        git.remove(marker, commit)
        raise
    print(f'Protecting build {build} with {marker}', flush=True)
    dispatch_by = started + timedelta(days=1)
    status = None
    try:
        # A legacy launcher may wait at a prompt or for images after acquiring its marker.
        # The watchdog stays with the launcher even if this guard is killed.
        if legacy:
            seconds = int((dispatch_by - datetime.now(timezone.utc)).total_seconds())
            if seconds <= 0:
                raise CleanupError('Legacy deployment timed out before dispatch')
            command = ['timeout', '--kill-after=10s', str(seconds), *command]
        env = dict(os.environ, SEPAL_REGISTRY_GUARDED='1', SEPAL_DISPATCH_BY=str(int(dispatch_by.timestamp())))
        status = child(command, env)
        if status:
            return status
    finally:
        if status != 0:
            print(f'Operation did not complete. Protection retained: {marker}', file=sys.stderr)
    if record:
        prefix = 'deployed/' + environment + '/'
        if legacy:
            # Older launchers may have already written their own completion record.
            earliest = started.strftime('%Y%m%dT%H%M%SZ')
            if any(name.startswith(prefix) and len(name.split('/')) == 4
                    and name.split('/')[2] >= earliest and name.endswith('/' + build) and sha == commit
                    for name, sha in git.read().items()):
                git.remove(marker, commit)
                release_superseded(git, environment, started)
                return 0
        name = prefix + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '/' + build
        print(f'Deployment succeeded. Recording {name} and releasing {marker}', flush=True)
        try:
            git.record_deployment(name, marker, commit)
        except CleanupError as error:
            raise CleanupError(f'Deployment succeeded. Recording is unconfirmed; check {name} and {marker}. {error}') from error
        release_superseded(git, environment, started)
    else:
        git.remove(marker, commit)
    return 0


def release_superseded(git, environment, started):
    """The environment now runs the recorded build, so markers of attempts started before it protect nothing."""
    prefix = f'deploying/{environment}/'
    try:
        earlier = {}
        for name, sha in git.read().items():
            if name.startswith(prefix):
                age = marker_age(name, started)
                if age is not None and age > timedelta(0):
                    earlier[name] = sha
        if earlier:
            git.expire(earlier)
            print(f'Released earlier {environment} deployment markers: ' + ', '.join(sorted(earlier)), flush=True)
    except CleanupError as error:
        print(f'Earlier {environment} deployment markers remain until expiry: {error}', file=sys.stderr)


def child(command, env=None, lock_fd=None):
    process = subprocess.Popen(command, env=env, start_new_session=True,
        pass_fds=() if lock_fd is None else (lock_fd,))
    try:
        status = process.wait()
        return status if status >= 0 else 128 - status
    except BaseException:
        try:
            os.killpg(process.pid, signal.SIGTERM)
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        except ProcessLookupError:
            pass
        raise


class DockerRegistry:
    def __init__(self, registry):
        self.registry = registry

    def docker(self, *args):
        result = subprocess.run(['docker', *args], capture_output=True, text=True)
        if result.returncode:
            raise CleanupError(f'Docker {args[0]} failed: {result.stderr.strip()}')
        return result.stdout.strip()

    def inspect(self, name):
        return json.loads(self.docker('inspect', '--format', '{{json .}}', name))

    def running(self):
        return self.inspect('docker-registry')['State']['Running']

    def gc_exists(self):
        return bool(self.docker('ps', '--all', '--quiet', '--filter', 'name=^/registry-gc$'))

    def remove_gc(self):
        if self.gc_exists():
            if self.inspect('registry-gc')['Config']['Labels'].get(GC_LABEL) != 'true':
                raise CleanupError('registry-gc is not a SEPAL cleanup container; refusing to remove it')
            self.docker('rm', '--force', 'registry-gc')
        if self.gc_exists():
            raise CleanupError('Garbage collection still exists; registry must stay stopped')

    def remove_cache_reset(self):
        query = ('ps', '--all', '--quiet', '--filter', 'name=^/' + R_CACHE_RESET + '$')
        if not self.docker(*query):
            return
        labels = self.inspect(R_CACHE_RESET)['Config']['Labels'] or {}
        if labels.get(R_CACHE_RESET_LABEL) != 'true':
            raise CleanupError(R_CACHE_RESET + ' is not a SEPAL cache reset container; refusing to remove it')
        self.docker('rm', '--force', R_CACHE_RESET)
        if self.docker(*query):
            raise CleanupError('R cache reset still exists; build must not start')
        print('Removed interrupted R cache reset', flush=True)

    def start(self):
        self.docker('start', 'docker-registry')

    def wait_ready(self):
        deadline = time.monotonic() + 60
        while True:
            try:
                self.registry.ready()
                return
            except CleanupError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.5)

    def check_version(self):
        version = self.docker('exec', 'docker-registry', 'registry', '--version')
        if not re.search(r'/v3\s+3\.', version):
            raise CleanupError('Cleanup requires the deployed Registry 3 image')

    def collect(self):
        image = self.inspect('docker-registry')['Image']
        self.docker('stop', 'docker-registry')
        # Create and start separately: an interrupted create can leave only a stopped container.
        self.docker('create', '--pull', 'never', '--name', 'registry-gc', '--label', GC_LABEL + '=true',
            '--network', 'none', '--volumes-from', 'docker-registry', '--entrypoint', 'registry',
            image, 'garbage-collect', '/etc/distribution/config.yml')
        self.docker('start', 'registry-gc')
        print('Registry stopped; garbage collection running. Pulls are temporarily unavailable.', flush=True)
        status = self.docker('wait', 'registry-gc')
        subprocess.run(['docker', 'logs', 'registry-gc'], check=True)
        if status != '0':
            raise CleanupError('Garbage collection failed with status ' + status)
        self.remove_gc()
        self.start()
        self.wait_ready()


def recover(git, host):
    host.remove_cache_reset()
    changed = host.gc_exists()
    if changed:
        host.remove_gc()
    if not host.running():
        host.start()
        changed = True
    refs = git.read()
    if changed or MAINTENANCE in refs:
        host.wait_ready()
        git.remove(MAINTENANCE)
        print('Registry recovery complete', flush=True)


def cleanup(git, registry, host, dry_run):
    try:
        git.create(MAINTENANCE, git.git('rev-parse', 'HEAD'))
        refs = git.read()
        now = datetime.now(timezone.utc)
        expired = {}
        blocked = False
        for name, sha in sorted(refs.items()):
            if name.startswith('deploying/'):
                age = marker_age(name, now)
                if age is not None and age >= MARKER_LIFETIME:
                    expired[name] = sha
                    print(f'Expired marker ({age.days} days old): {name}')
                else:
                    detail = 'unknown age' if age is None else f'{int(age.total_seconds() // 3600)} hours old'
                    print(f'Protected marker ({detail}): {name}')
                    blocked = True
        if blocked:
            print('Cleanup skipped; image consumers still have protection')
            return
        try:
            plan = plan_cleanup(registry, refs, git.repositories)
        except CleanupError as error:
            print(f'DRY RUN: no deletion, because protected images could not be established: {error}')
            return
        dry_run = dry_run or not plan.enabled
        print(('DRY RUN' if dry_run else 'APPLY') + ': keeping builds ' + ', '.join(sorted(plan.protected)))
        for reason in plan.reasons:
            print('DRY RUN: ' + reason)
        if not dry_run:
            host.check_version()
        for name in expired:
            build = name.split('/')[3]
            retention = 'retained' if build in plan.protected else 'outside retention'
            print(f'{"Would remove" if dry_run else "Removing"} {name} (build {build} is {retention})', flush=True)
        if expired and not dry_run:
            git.expire(expired)
        for repo, digest in plan.delete:
            print(f'{"Would delete" if dry_run else "Deleting"} {repo}@{digest}', flush=True)
            if not dry_run:
                registry.delete(repo, digest)
        if not dry_run:
            host.collect()
        for repo, tag in plan.untag:
            print(f'{"Would untag" if dry_run else "Untagging"} {repo}:{tag}', flush=True)
            if not dry_run:
                registry.delete(repo, tag)
        print(f'{len(plan.delete)} manifests; {len(plan.untag)} stale shared-image tags', flush=True)
    finally:
        # A second cancellation must not interrupt restoration of the registry.
        handlers = {s: signal.signal(s, signal.SIG_IGN) for s in (signal.SIGTERM, signal.SIGINT)}
        try:
            recover(git, host)
        finally:
            for signum, handler in handlers.items():
                signal.signal(signum, handler)


def marker_age(marker, now):
    parts = marker.split('/')
    if len(parts) not in (4, 5) or not BUILD.fullmatch(parts[3]):
        return None
    stamp = parts[2]
    if not re.fullmatch(r'[0-9]{8}T[0-9]{6}(?:\.[0-9]{1,6})?Z', stamp):
        return None
    pattern = '%Y%m%dT%H%M%S.%fZ' if '.' in stamp else '%Y%m%dT%H%M%SZ'
    try:
        return now - datetime.strptime(stamp, pattern).replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def recovery_repo(home):
    repo = home / 'registry-coordination.git'
    url = ET.parse(home / 'jobs/Sepal/config.xml').findtext('.//hudson.plugins.git.UserRemoteConfig/url')
    if not url:
        raise CleanupError('Cannot find the Jenkins Git remote for registry recovery')
    if not repo.exists():
        subprocess.run(['git', 'init', '--bare', '--quiet', str(repo)], check=True)
        subprocess.run(['git', '-C', str(repo), 'remote', 'add', 'origin', url], check=True)
    else:
        subprocess.run(['git', '-C', str(repo), 'remote', 'set-url', 'origin', url], check=True)
    return repo


class Cancelled(Exception):
    def __init__(self, signum):
        self.signum = signum


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='operation', required=True)
    commands.add_parser('recover')
    clean = commands.add_parser('cleanup')
    clean.add_argument('--dry-run', action='store_true')
    build = commands.add_parser('build')
    build.add_argument('command', nargs=argparse.REMAINDER)
    protect = commands.add_parser('protect')
    protect.add_argument('--repo', required=True)
    protect.add_argument('--environment', required=True)
    protect.add_argument('--build', required=True)
    protect.add_argument('--record', action='store_true')
    protect.add_argument('--wait', action='store_true')
    protect.add_argument('--legacy', action='store_true')
    protect.add_argument('--commit')
    protect.add_argument('--publish-key', metavar='PATH')
    protect.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()

    def cancelled(signum, _frame):
        raise Cancelled(signum)

    signal.signal(signal.SIGTERM, cancelled)
    signal.signal(signal.SIGINT, cancelled)
    try:
        if args.operation == 'protect':
            if args.publish_key and (not args.record or args.environment != 'prod' or args.legacy):
                parser.error('--publish-key requires a recorded, non-legacy production deployment')
            status = protect_run(GitTags(args.repo), args.environment, args.build, args.record,
                args.command[1:] if args.command[:1] == ['--'] else args.command, wait=args.wait,
                legacy=args.legacy, expected_commit=args.commit)
            if status or not args.publish_key:
                return status
            publisher = str(Path(args.repo) / 'bin/publish')
            published = False
            try:
                published = child([publisher, '--key', args.publish_key, '--yes', args.build]) == 0
            finally:
                if not published:
                    print(f'Build {args.build} is deployed to production. Retry publishing with '
                        f'bin/publish --key {shlex.quote(args.publish_key)} {args.build}', flush=True)
            return 0 if published else 1
        home = Path(os.environ['JENKINS_HOME'])
        home.mkdir(parents=True, exist_ok=True)
        with (home / 'registry.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            repo = recovery_repo(home) if args.operation == 'recover' else os.environ['WORKSPACE']
            git = GitTags(repo)
            registry = Registry(os.environ.get('REGISTRY_API_URL', 'http://docker-registry:5000'))
            host = DockerRegistry(registry)
            recover(git, host)
            if args.operation == 'cleanup':
                value = os.environ.get('DRY_RUN', 'true')
                if value not in ('true', 'false'):
                    raise CleanupError('DRY_RUN must be true or false')
                cleanup(git, registry, host, args.dry_run or value == 'true')
            elif args.operation == 'build':
                command = args.command[1:] if args.command[:1] == ['--'] else args.command
                return child(command, lock_fd=lock.fileno())
        return 0
    except Cancelled as error:
        return 128 + error.signum
    except (CleanupError, OSError, KeyError, ValueError, subprocess.SubprocessError) as error:
        print(f'Registry operation failed: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
