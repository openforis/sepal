"""Run vulnerability scanners without inheriting build or deployment credentials."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time

from registry_cleanup import CleanupError


# The upstream vulnerability DB is usually built daily.
DB_MAX_AGE = timedelta(hours=48)
TRIVY = ('trivy', 'image', '--no-progress', '--disable-telemetry', '--skip-version-check')
NPM_REGISTRY = 'https://registry.npmjs.org'
SHARED_IMAGE_PACKAGES = 'usr/local/src/sepal/lib/js/shared/node_modules/'


class ScanBudget:
    def __init__(self, seconds=45 * 60):
        self.seconds = seconds
        self.deadline = time.monotonic() + seconds

    def run(self, operation):
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            self.expired()
        # A registry socket timeout only bounds each read, so also cap the entire operation.
        previous = signal.signal(signal.SIGALRM, self.expired)
        try:
            signal.setitimer(signal.ITIMER_REAL, remaining)
            return operation()
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
            signal.signal(signal.SIGALRM, previous)

    def expired(self, *_):
        raise CleanupError('Nightly scan time budget exhausted')

    def timed(self, record, operation):
        return timed(record, lambda: self.run(operation))


def now():
    return datetime.now(timezone.utc)


def require_fresh_db(metadata, checked):
    try:
        # Trivy writes nanoseconds, while Python 3.9 expects at most microseconds.
        timestamp = re.sub(r'(\.\d{6})\d+', r'\1', metadata['UpdatedAt'])
        updated = datetime.fromisoformat(timestamp.replace('Z', '+00:00'))
        age = checked - updated
    except (ValueError, KeyError, TypeError, AttributeError):
        raise CleanupError('Trivy vulnerability DB timestamp is missing or invalid') from None
    if not -timedelta(minutes=5) <= age <= DB_MAX_AGE:
        raise CleanupError(f'Trivy vulnerability DB is stale or future-dated ({updated.isoformat()})')


class Scanners:
    def __init__(self, state, report_dir, scratch):
        self.cache = state / 'trivy'
        self.report_dir = report_dir
        home = scratch / 'home'
        home.mkdir()
        self.home = home
        self.env = {
            'PATH': os.environ['PATH'], 'HOME': str(home), 'LANG': 'C.UTF-8',
            'NPM_CONFIG_USERCONFIG': str(home / 'user.npmrc'),
            'NPM_CONFIG_GLOBALCONFIG': str(home / 'global.npmrc'),
            'NPM_CONFIG_CACHE': str(scratch / 'npm-cache'),
        }
        (report_dir / 'scans').mkdir()

    def command(self, command, name, *, cwd=None, timeout=600, accepted=(0,)):
        with (self.report_dir / (name + '.json')).open('wb') as stdout, \
                (self.report_dir / (name + '.log')).open('wb') as stderr:
            result = subprocess.run(command, env=self.env, cwd=cwd or self.home,
                timeout=timeout, stdout=stdout, stderr=stderr)
        if result.returncode not in accepted:
            raise CleanupError(f'{command[0]} exited {result.returncode} (see {name}.log)')

    def refresh_db(self, record):
        metadata = self.cache / 'db/metadata.json'
        # Force the upstream check while retaining the image and layer analysis cache.
        metadata.unlink(missing_ok=True)
        self.command((*TRIVY, '--cache-dir', str(self.cache), '--download-db-only'), 'scans/trivy-db')
        raw_metadata = metadata.read_text()
        (self.report_dir / 'scans/trivy-db.json').write_text(raw_metadata)
        record['metadata'] = json.loads(raw_metadata)
        require_fresh_db(record['metadata'], now())

    def upstream(self, image):
        self.command(('docker', 'buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', image),
            'scans/redis-manifest', timeout=120)
        descriptor = self.read('scans/redis-manifest')
        return descriptor['digest'], descriptor

    def image(self, reference, insecure, name):
        command = (*TRIVY, '--cache-dir', str(self.cache), '--skip-db-update', '--cache-backend', 'fs',
            '--scanners', 'vuln', '--list-all-pkgs', '--format', 'json', '--exit-code', '0', '--image-src', 'remote',
            '--platform', 'linux/amd64', '--parallel', '2')
        self.command((*command, *(['--insecure'] if insecure else []), reference), name)
        report = self.read(name)
        if report['SchemaVersion'] != 2 or report['ArtifactType'] != 'container_image' or not report['Metadata']:
            raise CleanupError(f'Unexpected Trivy report (see {name}.json)')
        scan = {'findings': []}
        layers = set(report['Metadata'].get('DiffIDs') or [])
        for result in report.get('Results') or []:
            vulnerabilities = result.get('Vulnerabilities') or []
            findings = [{
                'id': v['VulnerabilityID'], 'package': v['PkgName'], 'installed': v['InstalledVersion'],
                'fixed': v.get('FixedVersion', ''), 'severity': v['Severity'],
            } for v in vulnerabilities]
            for vulnerability, finding in zip(vulnerabilities, findings):
                layer = (vulnerability.get('Layer') or {}).get('DiffID')
                if layer in layers:
                    finding['layer'] = layer
            scan['findings'].extend(findings)
            if result.get('Type') != 'node-pkg' or result.get('Class') != 'lang-pkgs':
                continue
            paths = {p['FilePath'].lstrip('/') for p in result.get('Packages') or []
                if p.get('Name') and p.get('Version') and p.get('FilePath', '').lstrip('/').startswith(SHARED_IMAGE_PACKAGES)}
            if paths:
                shared = scan.setdefault('app_launcher_shared', {'package_count': 0, 'findings': []})
                shared['package_count'] += len(paths)
                shared['findings'].extend(finding for v, finding in zip(vulnerabilities, findings)
                    if v.get('PkgPath', '').lstrip('/') in paths)
        return scan

    def audit(self, directory, name):
        checked = now().isoformat()
        self.command(('npm', 'audit', '--omit=dev', '--json', '--package-lock-only', '--ignore-scripts',
            '--prefer-online', '--fetch-retries=1', '--fetch-timeout=30000', '--registry=' + NPM_REGISTRY),
            name, cwd=directory, timeout=90, accepted=(0, 1))
        report = self.read(name)
        if ('error' in report or report.get('auditReportVersion') != 2
                or not isinstance(report.get('vulnerabilities'), dict) or not isinstance(report.get('metadata'), dict)):
            raise CleanupError(f'npm did not return an audit report (see {name}.json)')
        args = ('node', str(Path(__file__).with_name('security_audit_findings.cjs')), shutil.which('npm'),
            str(self.report_dir / (name + '.json')), str(directory / 'package-lock.json'))
        result = subprocess.run(args, env=self.env, cwd=self.home, capture_output=True, text=True, timeout=30)
        if result.returncode:
            with (self.report_dir / (name + '.log')).open('a') as log:
                log.write(result.stderr)
            raise CleanupError(f'Cannot map npm advisories to installed versions (see {name}.log)')
        return {'checked_at': checked, 'findings': json.loads(result.stdout)}

    def read(self, name):
        try:
            return json.loads((self.report_dir / (name + '.json')).read_text())
        except ValueError:
            raise CleanupError(f'Scanner output is not valid JSON (see {name}.log and {name}.json)') from None


ERRORS = (CleanupError, OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError)


def timed(record, operation):
    started = time.monotonic()
    try:
        return operation()
    except ERRORS as error:
        record['error'] = str(error)
    finally:
        record['seconds'] = round(time.monotonic() - started, 3)
