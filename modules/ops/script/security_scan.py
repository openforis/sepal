#!/usr/bin/env python3
"""Report vulnerabilities in the releases selected by the nightly Jenkins job."""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import urlsplit

from registry_cleanup import CleanupError, Registry, build_records, deployment_records
from registry_maintenance import GitTags
from security_report import write_report
from security_scanners import ERRORS, ScanBudget, Scanners, now, timed


DIGEST = re.compile(r'sha256:[a-f0-9]{64}')
LIB_DEPENDENCY = re.compile(r'(?:file:)?\.\./\.\./lib/js/([a-z0-9-]+)')
APP_LAUNCHER_IMAGE = 'openforis/app-launcher'
APP_LAUNCHER_SHARED_LOCK = 'modules/app-launcher/lib/shared/package-lock.json'
EMPTY_GIT_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'


def targets(git, budget, remote_error=None):
    result = {}
    errors = {}
    refs = {}
    try:
        if remote_error:
            raise CleanupError(remote_error)
        refs = budget.run(git.read)
    except ERRORS as error:
        errors['release tags'] = str(error)
    builds = build_records(refs)
    commits = {build: {commit} for entries in builds.values() for _, build, commit in entries}
    for label, env in (('production', 'prod'), ('test', 'test')):
        distinct = {}
        error = errors.get('release tags')
        try:
            for timestamp, build, commit in sorted(deployment_records(refs, env), reverse=True):
                distinct.setdefault(build, (commit, timestamp.isoformat() + 'Z'))
                commits.setdefault(build, set()).add(commit)
        except CleanupError as exc:
            error = str(exc)
        choices = list(distinct.items())
        for index, slot in enumerate(('current', 'previous')):
            name = f'{label}-{slot}'
            if error or index >= len(choices):
                result[name] = {'errors': [error or f'Missing {slot} {env} deployment tag']}
            else:
                build, (commit, deployed) = choices[index]
                result[name] = {'build': build, 'commit': commit, 'deployed_at': deployed, 'locks': True}

    for label, suffix in (('production', ''), ('test', '-test')):
        name = f'{label}-candidate'
        if entries := builds.get(suffix):
            _, build, commit = max(entries)
            result[name] = {'build': build, 'commit': commit}
        else:
            result[name] = {'errors': [errors.get('release tags', f'Missing ordinary {label} build tag')]}

    heads = {}
    try:
        if remote_error:
            raise CleanupError(remote_error)
        advertised = budget.run(lambda: git.git('ls-remote', '--heads', 'origin', 'refs/heads/master', 'refs/heads/dev'))
        for line in advertised.splitlines():
            commit, ref = line.split()
            heads[ref.removeprefix('refs/heads/')] = commit
    except ERRORS as error:
        errors['heads'] = str(error)
    for branch in ('master', 'dev'):
        if branch in heads and 'heads' not in errors:
            result[branch] = {'commit': heads[branch], 'locks': True}
        else:
            result[branch] = {'errors': [errors.get('heads', f'Missing private origin branch {branch}')]}

    for target in result.values():
        if 'build' in target and len(commits[target['build']]) > 1:
            target['errors'] = [f"Conflicting commits for build {target['build']}"]
            target['build_conflict'] = True
    result['redis-upstream'] = {}
    return result


def platform_digest(digest, manifest):
    if not DIGEST.fullmatch(digest):
        raise CleanupError('Invalid registry manifest digest')
    if 'manifests' not in manifest:
        return digest
    matches = {item['digest'] for item in manifest['manifests']
        if item.get('platform', {}).get('os') == 'linux' and item['platform'].get('architecture') == 'amd64'}
    if len(matches) != 1 or not DIGEST.fullmatch(next(iter(matches))):
        raise CleanupError('Image index does not identify a unique linux/amd64 image')
    return next(iter(matches))


def lock_projects(git, commit, repositories):
    git.ensure_commit(commit)
    files = {}
    for entry in filter(None, git.git('ls-tree', '-r', '-z', commit).split('\0')):
        metadata, path = entry.split('\t', 1)
        files[path] = metadata.split()[2]
    projects = {}
    for repository in repositories:
        directory = 'modules/' + repository.removeprefix('openforis/')
        lock, package = f'{directory}/package-lock.json', f'{directory}/package.json'
        if lock not in files and package not in files:
            continue
        projects[lock] = package
        if package not in files:
            continue
        manifest = json.loads(git.git('show', commit + ':' + package))
        for dependency in manifest.get('dependencies', {}).values():
            if match := LIB_DEPENDENCY.fullmatch(dependency):
                lib = match[1]
                lib_package = f'lib/js/{lib}/package.json'
                lib_lock = f'{directory}/lib/{lib}/package-lock.json'
                # The build installs library dependencies using the module's copy of the lock.
                shared_lock = f'lib/js/{lib}/package-lock.json'
                projects[shared_lock if lib_lock not in files and shared_lock in files else lib_lock] = lib_package
    if not projects:
        raise CleanupError(f'No application lockfiles at {commit}')
    return {lock: (package, (files.get(lock), files.get(package))) for lock, package in projects.items()}


def audit_commit(git, scanners, commit, repositories, record, scratch, budget, audited):
    projects = budget.run(lambda: lock_projects(git, commit, repositories))
    lockfiles = record['lockfiles'] = {}
    for index, (lock, (package, pair)) in enumerate(projects.items()):
        if pair[0] is None:
            lockfiles[lock] = {'error': f'Missing lockfile at {commit}'}
            continue
        if pair[1] is None:
            lockfiles[lock] = {'error': f'Missing manifest {package} at {commit}'}
            continue
        if lock == APP_LAUNCHER_SHARED_LOCK and pair[0] == EMPTY_GIT_BLOB:
            lockfiles[lock] = {'requires_image_fallback': True}
            continue
        if pair not in audited:
            entry = {}

            def audit():
                lock_contents = git.git('show', commit + ':' + lock)
                if not lock_contents:
                    raise CleanupError(f'Empty lockfile at {commit}')
                with tempfile.TemporaryDirectory(dir=scratch) as root:
                    directory = Path(root) / Path(lock).parent
                    directory.mkdir(parents=True, exist_ok=True)
                    (directory / 'package-lock.json').write_text(lock_contents + '\n')
                    (directory / 'package.json').write_text(git.git('show', commit + ':' + package) + '\n')
                    entry['artifact'] = f'scans/npm-{commit}-{index}'
                    return scanners.audit(directory, entry['artifact'])

            if result := budget.timed(entry, audit):
                entry.update(result)
            audited[pair] = entry
        lockfiles[lock] = audited[pair]


def app_launcher_image_evidence(report, target):
    # Deployments need their own digest. Branch tips can use a scanned build of the exact commit.
    sources = [target] if 'build' in target else (
        source for source in report['targets'].values() if source.get('commit') == target['commit'])
    for source in sources:
        for image in source['images']:
            if image['image'] != APP_LAUNCHER_IMAGE or 'error' in image:
                continue
            scanned = report['image_scans'][image['digest']]
            if 'error' not in scanned and (shared := scanned.get('app_launcher_shared')):
                return {'image': image['image'], 'tag': image['tag'], 'digest': image['digest'],
                    'artifact': scanned['artifact'] + '.json', 'package_count': shared['package_count']}
    return None


def scan(git, registry, scanners, scratch, redis, remote_error=None, *, budget=None):
    budget = budget or ScanBudget()
    report = {'started_at': now().isoformat(), 'time_budget_seconds': budget.seconds,
        'targets': targets(git, budget, remote_error),
        'trivy_db': {'artifact': 'scans/trivy-db'}, 'image_scans': {}, 'lockfile_scans': {}}
    db = report['trivy_db']
    print('Refreshing Trivy vulnerability data', flush=True)
    budget.timed(db, lambda: scanners.refresh_db(db))
    historical, resolved, audited = {}, {}, {}
    registry_url = urlsplit(registry.url)

    def resolve(name, tag, upstream):
        key = (name, tag)
        if key in resolved:
            return resolved[key]
        image = resolved[key] = {'image': name, 'tag': tag}

        def find():
            found = scanners.upstream(f'{name}:{tag}') if upstream else registry.manifest(name, tag)
            if found is None:
                raise CleanupError('Expected image tag is missing')
            image['tag_digest'], manifest = found
            image['digest'] = platform_digest(image['tag_digest'], manifest)

        budget.timed(image, find)
        return image

    def scan_image(image, upstream):
        digest = image['digest']
        scans = report['image_scans']
        if digest not in scans:
            name = image['image']
            reference = f'{name if upstream else registry_url.netloc + "/" + name}@{digest}'
            entry = scans[digest] = {'reference': reference, 'artifact': 'scans/image-' + digest[7:]}
            if 'error' in db:
                entry['error'] = db['error']
            else:
                result = budget.timed(entry, lambda: scanners.image(reference,
                    not upstream and registry_url.scheme == 'http', entry['artifact']))
                if result is not None:
                    entry.update(result)
        return scans[digest]

    for name, target in report['targets'].items():
        print(f'Checking {name}', flush=True)
        errors = target.setdefault('errors', [])
        expected = []
        repositories = None
        build, commit = target.get('build'), target.get('commit')
        upstream = name == 'redis-upstream'
        if upstream:
            target['series'] = redis
            expected = [('docker.io/library/redis', redis.removeprefix('redis:'))]
        elif commit and (target.get('locks') or (build and not target.get('build_conflict'))):
            if commit not in historical:
                item = historical[commit] = {}
                item['repositories'] = budget.timed(item, lambda: sorted(set(git.repositories(commit))))
            item = historical[commit]
            if item.get('error'):
                errors.append('Expected image list: ' + item['error'])
            else:
                repositories = item['repositories']
                if build and not target.get('build_conflict'):
                    expected = [(repo, build) for repo in repositories]
        target['images'] = [resolve(repo, tag, upstream) for repo, tag in expected]
        for image in target['images']:
            location = f"{image['image']}:{image['tag']}"
            if 'error' in image:
                errors.append(f"{location}: {image['error']}")
            elif error := scan_image(image, upstream).get('error'):
                errors.append(f'{location}: {error}')

        if target.get('locks') and repositories is not None:
            audits = report['lockfile_scans']
            if commit not in audits:
                entry = audits[commit] = {}
                timed(entry, lambda: audit_commit(git, scanners, commit, repositories, entry, scratch, budget, audited))
            entry = audits[commit]
            if 'error' in entry:
                errors.append('Application lockfiles: ' + entry['error'])
            for path, audit in entry.get('lockfiles', {}).items():
                if 'error' in audit:
                    errors.append(f"{path}: {audit['error']}")
    for target in report['targets'].values():
        audits = report['lockfile_scans'].get(target.get('commit'), {}) if target.get('locks') else {}
        lock = audits.get('lockfiles', {}).get(APP_LAUNCHER_SHARED_LOCK, {})
        if lock.get('requires_image_fallback'):
            if evidence := app_launcher_image_evidence(report, target):
                target['lockfile_fallbacks'] = {APP_LAUNCHER_SHARED_LOCK: evidence}
            else:
                target['errors'].append(f'{APP_LAUNCHER_SHARED_LOCK}: Empty lockfile and no successful '
                    'app-launcher image scan with verified shared package inventory for this target')
    report['finished_at'] = now().isoformat()
    return report


def open_git(state, origin):
    repo = state / 'git'
    git = GitTags(repo, timeout=90)
    if not (repo / 'HEAD').exists():
        GitTags(state, timeout=90).git('init', '--bare', str(repo))
    # This remote belongs to the scan's local object cache only.
    git.git('config', 'remote.origin.url', origin)
    return git


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', required=True)
    parser.add_argument('--redis', default='redis:6')
    args = parser.parse_args()
    if not re.fullmatch(r'redis:[a-zA-Z0-9][a-zA-Z0-9_.-]*', args.redis):
        parser.error('--redis must be a Docker Hub Redis series such as redis:6')
    os.environ['GIT_TERMINAL_PROMPT'] = '0'
    state = Path(os.environ['JENKINS_HOME']).resolve() / 'sepal-security'
    output = Path(os.environ['WORKSPACE']).resolve() / 'build-logs/security'
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    if output.exists():
        shutil.rmtree(output)
    output.mkdir(parents=True)
    budget = ScanBudget()
    git = None
    remote_error = None
    try:
        git = budget.run(lambda: open_git(state, args.origin))
    except ERRORS as error:
        remote_error = str(error)
    registry = Registry(os.environ.get('REGISTRY_API_URL', 'http://docker-registry:5000'))
    with tempfile.TemporaryDirectory(prefix='sepal-security-') as scratch:
        scratch = Path(scratch)
        report = scan(git, registry, Scanners(state, output, scratch), scratch, args.redis, remote_error, budget=budget)
    return write_report(report, output, state)


if __name__ == '__main__':
    raise SystemExit(main())
