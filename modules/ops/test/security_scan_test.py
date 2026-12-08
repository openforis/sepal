"""Exercise nightly coverage and comparisons using disposable Git and scanner fixtures."""
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'script'))
from registry_cleanup import CleanupError
from registry_maintenance import GitTags
from security_report import write_report
from security_scan import open_git, scan
from security_scanners import ScanBudget, require_fresh_db


LOCK = 'modules/gui/package-lock.json'
SHARED_LOCK = 'modules/gui/lib/shared/package-lock.json'
RETIRED_LOCK = 'modules/retired/package-lock.json'
IMAGE = {'id': 'CVE-fixture-1', 'package': 'openssl', 'installed': '1.0', 'fixed': '1.1', 'severity': 'CRITICAL'}
LOCK_FINDING = {'id': 'GHSA-fixture', 'package': 'fixture', 'installed': '1.0', 'fixed': '2.0', 'severity': 'HIGH'}
OLD_DIGEST = 'sha256:' + 'a' * 64
NEW_DIGEST = 'sha256:' + 'b' * 64
UPSTREAM_DIGEST = 'sha256:' + 'c' * 64
INDEX_DIGEST = 'sha256:' + 'd' * 64
ERROR_DIGEST = 'sha256:' + 'e' * 64


class RegistryFixture:
    url = 'http://fixture:5000/'

    def __init__(self):
        self.lookups = Counter()
        self.missing = set()
        self.lookup_failures = set()

    def manifest(self, repository, tag):
        self.lookups[repository, tag] += 1
        if (repository, tag) in self.lookup_failures:
            raise CleanupError('Registry timed out')
        if (repository, tag) in self.missing:
            return None
        if repository == 'openforis/gui' and tag in ('9', '54-test'):
            return OLD_DIGEST, {}
        if repository == 'openforis/worker':
            # A runnable manifest and a BuildKit attestation share this image index.
            return INDEX_DIGEST, {'manifests': [
                {'digest': NEW_DIGEST, 'platform': {'os': 'linux', 'architecture': 'amd64'}},
                {'digest': ERROR_DIGEST, 'platform': {'os': 'unknown', 'architecture': 'unknown'}},
            ]}
        return NEW_DIGEST, {}


class ScannerFixture:
    def __init__(self, *, advisory=True, stale=False, image_error=None, lock_error=False):
        self.advisory = advisory
        self.stale = stale
        self.image_error = image_error
        self.lock_error = lock_error
        self.refreshes = 0
        self.images = []
        self.locks = []

    def refresh_db(self, record):
        self.refreshes += 1
        checked = datetime(2026, 12, 8, 20, tzinfo=timezone.utc)
        age = timedelta(days=3) if self.stale else timedelta(hours=25)
        record['metadata'] = {'UpdatedAt': (checked - age).isoformat()}
        require_fresh_db(record['metadata'], checked)

    def upstream(self, image):
        assert image == 'docker.io/library/redis:6'
        return UPSTREAM_DIGEST, {}

    def image(self, reference, insecure, artifact):
        self.images.append(reference)
        assert insecure == reference.startswith('fixture:5000/')
        if self.image_error and reference.endswith(self.image_error):
            raise CleanupError('Trivy failed')
        return [IMAGE] if self.advisory and reference.endswith(OLD_DIGEST) else []

    def audit(self, directory, artifact):
        payload = json.loads((directory / 'package-lock.json').read_text())
        manifest = json.loads((directory / 'package.json').read_text())
        self.locks.append((payload['fixture'], manifest['name']))
        if self.lock_error and payload['fixture'] == 'old-gui':
            # npm can use exit 1 both for vulnerabilities and scanner errors.
            raise CleanupError('npm did not return an audit report')
        return {'findings': [LOCK_FINDING] if self.advisory and payload['fixture'] == 'old-gui' else []}


class NightlySecurityTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.state = self.root / 'state'
        self.state.mkdir()
        repo = self.root / 'origin'
        repo.mkdir()
        self.git = GitTags(repo)
        self.git.git('init', '-b', 'master')
        self.git.git('config', 'user.email', 'fixture@example.com')
        self.git.git('config', 'user.name', 'Fixture')
        self.write(LOCK, {'fixture': 'old-gui'})
        self.write(SHARED_LOCK, {'fixture': 'shared'})
        self.write('lib/js/shared/package.json', {'name': 'sepal'})
        self.write('modules/gui/package.json', {'name': 'gui', 'dependencies': {'sepal': '../../lib/js/shared'}})
        self.write('modules/gui/lib/db/package-lock.json', {'fixture': 'unused'})
        self.write('modules/gui/test/fixture/package-lock.json', {'fixture': 'test-only'})
        self.write(RETIRED_LOCK, {'fixture': 'retired'})
        self.write('modules/retired/package.json', {'name': 'retired'})
        self.write('modules/r-proxy/package-lock.json', {'fixture': 'build-only'})
        self.write('modules/r-proxy/package.json', {'name': 'r-proxy', 'dependencies': {'sepal': '../../lib/js/shared'}})
        self.write('modules/r-proxy/lib/shared/package-lock.json', {'fixture': 'build-only shared'})
        self.write('package-lock.json', {'fixture': 'root tooling'})
        self.write('dev-env/package-lock.json', {'fixture': 'dev-env'})
        self.write('modules/ops/script/build-and-push-images.sh', 'push gui\npush retired\npush worker\n')
        self.old = self.commit()
        self.git.git('switch', '-c', 'dev')
        self.write(LOCK, {'fixture': 'new-gui'})
        self.write('dev-env/config/deps.json',
            {'gui': {'ci': 'push'}, 'worker': {'ci': 'push'}, 'r-proxy': {'ci': 'build'}})
        self.new = self.commit()
        for tag, commit in {
            'build-9': self.old, 'build-101': self.new, 'build-411-test': self.new, 'build-54-test': self.old,
            'build-999-weekly': self.old, 'build-999-hotfix': self.old,
            'deployed/prod/20261207T133000Z/101': self.new,
            'deployed/prod/20261208T133000Z/9': self.old,
            'deployed/prod/20261206T133000Z/9': self.old,
            'deployed/prod/20261203T133000Z/9': self.old,
            'deployed/test/20261201T133000Z/54-test': self.old,
            'deployed/test/20261208T133000Z/411-test': self.new,
        }.items():
            self.git.git('tag', '-a', '-m', 'Fixture', tag, commit)
        # Redeploying the current build must not consume the previous-release slot.
        self.git.git('tag', 'deployed/prod/20261208T140000Z/9', self.old)
        self.registry = RegistryFixture()
        self.reader = open_git(self.state, str(repo))

    def write(self, name, content):
        path = self.root / 'origin' / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content if isinstance(content, str) else json.dumps(content))

    def commit(self):
        self.git.git('add', '.')
        self.git.git('commit', '-m', 'Fixture snapshot')
        return self.git.git('rev-parse', 'HEAD')

    def run_nightly(self, scanners, *, budget=None):
        with tempfile.TemporaryDirectory(dir=self.root) as scratch, redirect_stdout(io.StringIO()) as console:
            report = scan(self.reader, self.registry, scanners, scratch, 'redis:6', budget=budget)
            output = self.root / 'build-logs/security'
            output.mkdir(parents=True, exist_ok=True)
            status = write_report(report, output, self.state)
        return status, json.loads((output / 'report.json').read_text()), (output / 'summary.txt').read_text(), console.getvalue()

    def test_orders_releases_uses_historical_image_lists_and_deduplicates(self):
        scanners = ScannerFixture()
        status, report, summary, console = self.run_nightly(scanners)
        self.assertEqual(status, 0)
        self.assertEqual(scanners.refreshes, 1)
        targets = report['targets']
        self.assertEqual([targets[name]['build'] for name in (
            'production-current', 'production-previous', 'test-current', 'test-previous',
            'production-candidate', 'test-candidate')], ['9', '101', '411-test', '54-test', '101', '411-test'])
        self.assertEqual([image['image'] for image in targets['production-current']['images']],
            ['openforis/gui', 'openforis/retired', 'openforis/worker'])
        self.assertEqual([image['image'] for image in targets['production-candidate']['images']],
            ['openforis/gui', 'openforis/worker'])
        self.assertEqual(set(self.registry.lookups.values()), {1})
        self.assertEqual(len(scanners.images), 3)
        self.assertEqual(targets['production-current']['images'][2]['tag_digest'], INDEX_DIGEST)
        self.assertEqual(targets['production-current']['images'][2]['digest'], NEW_DIGEST)
        self.assertCountEqual(scanners.locks, [('old-gui', 'gui'), ('new-gui', 'gui'), ('shared', 'sepal'), ('retired', 'retired')])
        old_locks = report['lockfile_scans'][self.old]['lockfiles']
        new_locks = report['lockfile_scans'][self.new]['lockfiles']
        self.assertEqual(set(old_locks), {LOCK, SHARED_LOCK, RETIRED_LOCK})
        self.assertEqual(set(new_locks), {LOCK, SHARED_LOCK})
        self.assertEqual(old_locks[SHARED_LOCK]['artifact'], new_locks[SHARED_LOCK]['artifact'])
        self.assertEqual(report['lockfile_scans'].keys(), {self.old, self.new})
        self.assertIn('production-candidate | clears this image finding', summary)
        self.assertIn('lockfile clearance not evaluated', summary)
        self.assertEqual(summary.count(IMAGE['id']), 1)
        self.assertIn('openforis/gui:54-test', summary)
        self.assertIn('production-current', summary.splitlines()[0])
        self.assertIn('baseline', console)

    def test_refreshes_unchanged_inputs_and_uses_last_complete_after_partial(self):
        first = ScannerFixture(advisory=False)
        self.assertEqual(self.run_nightly(first)[0], 0)
        original = json.loads((self.state / 'last-complete.json').read_text())['production-current']
        self.registry.missing.add(('openforis/worker', '9'))
        self.registry.lookup_failures.add(('openforis/gui', '411-test'))
        partial = ScannerFixture(lock_error=True)
        status, report, summary, _ = self.run_nightly(partial)
        self.assertEqual(status, 1)
        self.assertEqual(report['targets']['production-current']['build'], '9')
        self.assertEqual(report['targets']['test-candidate']['build'], '411-test')
        self.assertIn('Expected image tag is missing', summary)
        self.assertIn('Registry timed out', summary)
        self.assertIn('npm did not return an audit report', summary)
        self.assertIn('test-candidate | incomplete (clearance unknown)', summary)
        self.assertEqual(json.loads((self.state / 'last-complete.json').read_text())['production-current'], original)
        self.registry.missing.clear()
        self.registry.lookup_failures.clear()
        complete = ScannerFixture()
        status, report, summary, console = self.run_nightly(complete)
        self.assertEqual(status, 0)
        self.assertEqual([first.refreshes, partial.refreshes, complete.refreshes], [1, 1, 1])
        self.assertEqual(complete.images, first.images)
        self.assertEqual(complete.locks, first.locks)
        comparison = report['comparisons']['production-current']
        self.assertEqual(comparison['previous']['checked_at'], original['checked_at'])
        self.assertEqual(comparison['new'], 2)
        self.assertIn(LOCK_FINDING['id'], summary)
        self.assertIn('New critical production findings: production-current ' + IMAGE['id'], console)

    def test_scanner_errors_and_stale_advisories_do_not_hide_independent_scans(self):
        status, report, summary, _ = self.run_nightly(ScannerFixture(image_error=OLD_DIGEST))
        self.assertEqual(status, 1)
        self.assertIn('Trivy failed', summary)
        self.assertEqual(report['targets']['production-candidate']['errors'], [])
        self.assertEqual(report['targets']['master']['errors'], [])
        stale = ScannerFixture(stale=True)
        status, report, summary, _ = self.run_nightly(stale)
        self.assertEqual(status, 1)
        self.assertEqual(stale.images, [])
        self.assertEqual(len(stale.locks), 4)
        self.assertIn('Trivy vulnerability DB is stale', summary)
        self.assertEqual(report['targets']['master']['errors'], [])
        self.assertIn('redis-upstream', report['incomplete_targets'])

        status, report, _, _ = self.run_nightly(ScannerFixture())
        self.assertEqual(status, 0)
        self.assertTrue(report['comparisons']['production-current']['baseline'])
        self.assertFalse(report['comparisons']['production-candidate']['baseline'])

    def test_scans_identical_locks_separately_when_manifests_differ(self):
        self.write('lib/js/shared/package.json', {'name': 'sepal-renamed'})
        new_head = self.commit()
        scanners = ScannerFixture()
        status, report, _, _ = self.run_nightly(scanners)
        self.assertEqual(status, 0)
        self.assertEqual(report['targets']['dev']['commit'], new_head)
        self.assertEqual(scanners.locks.count(('shared', 'sepal')), 1)
        self.assertEqual(scanners.locks.count(('shared', 'sepal-renamed')), 1)

    def test_published_application_without_lockfile_makes_branch_incomplete(self):
        self.git.git('rm', LOCK)
        self.write('modules/worker/package.json', {'name': 'worker'})
        self.write('modules/worker/package-lock.json', {'fixture': 'worker'})
        commit = self.commit()
        scanners = ScannerFixture()
        status, report, summary, _ = self.run_nightly(scanners)
        self.assertEqual(status, 1)
        self.assertEqual(report['incomplete_targets'], ['dev'])
        self.assertIn(f'{LOCK}: Missing lockfile at {commit}', summary)
        locks = report['lockfile_scans'][commit]['lockfiles']
        self.assertIn('error', locks[LOCK])
        self.assertEqual(locks['modules/worker/package-lock.json']['findings'], [])
        self.assertEqual(locks[SHARED_LOCK]['findings'], [])
        self.assertIn(('worker', 'worker'), scanners.locks)

    def test_audit_outage_exhausts_run_budget_and_preserves_partial_report(self):
        self.assertEqual(self.run_nightly(ScannerFixture())[0], 0)
        previous = json.loads((self.state / 'last-complete.json').read_text())['production-current']
        elapsed = 0
        scanners = ScannerFixture()

        def audit(directory, artifact):
            nonlocal elapsed
            scanners.locks.append(directory)
            elapsed += 90
            raise subprocess.TimeoutExpired('npm audit', 90)

        scanners.audit = audit
        self.registry.lookups.clear()
        with patch('security_scanners.time.monotonic', side_effect=lambda: elapsed):
            status, report, summary, console = self.run_nightly(scanners, budget=ScanBudget(180))
        self.assertEqual(status, 1)
        self.assertEqual(len(scanners.locks), 2)
        self.assertEqual(set(self.registry.lookups), {('openforis/' + name, '9') for name in ('gui', 'retired', 'worker')})
        self.assertEqual(len(report['incomplete_targets']), 9)
        self.assertIn('npm audit', summary)
        self.assertIn('Nightly scan time budget exhausted', summary)
        self.assertIn('Incomplete scans: production-current', console)
        self.assertIn('production-current [build 9', summary)
        self.assertIn(IMAGE['id'], summary)
        self.assertEqual(json.loads((self.state / 'last-complete.json').read_text())['production-current'], previous)

    def test_expiring_after_digest_resolution_still_writes_report(self):
        class ExpireAfterResolution(ScanBudget):
            def timed(self, record, operation):
                def interrupt():
                    result = operation()
                    if record.get('digest') == OLD_DIGEST:
                        self.deadline = time.monotonic()
                        self.expired()
                    return result

                return super().timed(record, interrupt)

        status, report, summary, console = self.run_nightly(ScannerFixture(), budget=ExpireAfterResolution())
        self.assertEqual(status, 1)
        image = report['targets']['production-current']['images'][0]
        self.assertEqual(image['digest'], OLD_DIGEST)
        self.assertEqual(image['error'], 'Nightly scan time budget exhausted')
        self.assertNotIn(OLD_DIGEST, report['image_scans'])
        self.assertIn('openforis/gui:9: Nightly scan time budget exhausted', summary)
        self.assertIn('Incomplete scans: production-current', console)

    def test_clean_deployment_does_not_alert_for_previous_production(self):
        self.assertEqual(self.run_nightly(ScannerFixture())[0], 0)
        self.git.git('tag', 'deployed/prod/20261209T140000Z/101', self.new)
        status, report, summary, console = self.run_nightly(ScannerFixture())
        self.assertEqual(status, 0)
        self.assertEqual(report['targets']['production-current']['build'], '101')
        self.assertEqual(report['targets']['production-previous']['build'], '9')
        self.assertEqual(report['new_critical_production'], [])
        self.assertIn('New critical production findings: none', console)
        self.assertIn('  production-previous [build 9', summary)

    def test_git_failure_keeps_upstream_and_marks_missing_coverage(self):
        self.reader.git('config', 'remote.origin.url', str(self.root / 'missing'))
        status, report, _, _ = self.run_nightly(ScannerFixture())
        self.assertEqual(status, 1)
        self.assertEqual(len(report['incomplete_targets']), 8)
        self.assertEqual(report['targets']['redis-upstream']['errors'], [])

    def test_missing_or_ambiguous_tags_never_substitute_older_builds(self):
        self.git.git('tag', '-d', 'deployed/test/20261201T133000Z/54-test')
        self.git.git('tag', 'deployed/prod/20261208T150000Z/9', self.new)
        status, report, _, _ = self.run_nightly(ScannerFixture())
        self.assertEqual(status, 1)
        current = report['targets']['production-current']
        self.assertEqual(current['build'], '9')
        self.assertIn('Conflicting commits', current['errors'][0])
        self.assertEqual(current['images'], [])
        self.assertEqual(report['targets']['test-previous']['errors'], ['Missing previous test deployment tag'])
        self.assertEqual(report['targets']['production-previous']['errors'], [])


class AdvisoryTimestampTest(unittest.TestCase):
    def test_reads_real_trivy_timestamp_precision(self):
        checked = datetime(2026, 12, 8, 20, tzinfo=timezone.utc)
        require_fresh_db({'UpdatedAt': '2026-12-07T13:03:22.937858219Z'}, checked)
        for timestamp in ('2026-12-08T21:03:22.937858219Z', '2026-12-01T13:03:22.937858219Z', 'yesterday', None):
            with self.subTest(timestamp=timestamp), self.assertRaises(CleanupError):
                require_fresh_db({'UpdatedAt': timestamp}, checked)


class ScanBudgetTest(unittest.TestCase):
    def test_interrupts_a_running_scanner_at_the_run_deadline(self):
        started = time.monotonic()
        budget = ScanBudget(0.1)
        with self.assertRaisesRegex(CleanupError, 'Nightly scan time budget exhausted'):
            budget.run(lambda: subprocess.run([sys.executable, '-c', 'import time; time.sleep(10)']))
        self.assertLess(time.monotonic() - started, 2)


if __name__ == '__main__':
    unittest.main()
