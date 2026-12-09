"""Exercise nightly coverage and comparisons using disposable Git and scanner fixtures."""
from collections import Counter
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
import gzip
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
from security_scan import APP_LAUNCHER_SHARED_LOCK, open_git, scan
from security_scanners import ScanBudget, Scanners, require_fresh_db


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
LAUNCHER_PROD_DIGEST = 'sha256:' + '1' * 64
LAUNCHER_TEST_DIGEST = 'sha256:' + '2' * 64
LAUNCHER_PROD_TAG = 'deployed/prod/20261207T133000Z/101'
LAUNCHER_TEST_TAG = 'deployed/test/20261208T133000Z/411-test'
SHARED_PACKAGE = 'usr/local/src/sepal/lib/js/shared/node_modules/koa/package.json'
OTHER_PACKAGE = 'usr/local/src/sepal/modules/app-launcher/node_modules/express/package.json'
SHARED_RESULT = {'Target': 'Node.js', 'Class': 'lang-pkgs', 'Type': 'node-pkg',
    'Packages': [{'Name': 'koa', 'Version': '3.0.0', 'FilePath': SHARED_PACKAGE}],
    'Vulnerabilities': [{'VulnerabilityID': 'GHSA-shared', 'PkgName': 'koa', 'InstalledVersion': '3.0.0',
        'PkgPath': SHARED_PACKAGE, 'Severity': 'HIGH'}]}
OTHER_RESULT = dict(SHARED_RESULT, Packages=[{'Name': 'express', 'Version': '5.0.0', 'FilePath': OTHER_PACKAGE}],
    Vulnerabilities=[{'VulnerabilityID': 'GHSA-launcher', 'PkgName': 'express', 'InstalledVersion': '5.0.0',
        'PkgPath': OTHER_PACKAGE, 'Severity': 'HIGH'}])


class RegistryFixture:
    url = 'http://fixture:5000/'

    def __init__(self):
        self.lookups = Counter()
        self.missing = set()
        self.lookup_failures = set()
        self.digests = {}

    def manifest(self, repository, tag):
        self.lookups[repository, tag] += 1
        if (repository, tag) in self.lookup_failures:
            raise CleanupError('Registry timed out')
        if (repository, tag) in self.missing:
            return None
        if digest := self.digests.get((repository, tag)):
            return digest, {}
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
        return {'findings': [IMAGE] if self.advisory and reference.endswith(OLD_DIGEST) else []}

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

    def publish_app_launcher_fixture(self):
        self.write('dev-env/config/deps.json', {'gui': {'ci': 'push'}, 'worker': {'ci': 'push'},
            'app-launcher': {'ci': 'push'}, 'r-proxy': {'ci': 'build'}})
        self.write('modules/app-launcher/package.json', {'name': 'app-launcher', 'dependencies': {'sepal': '../../lib/js/shared'}})
        self.write('modules/app-launcher/package-lock.json', {'fixture': 'app-launcher'})
        self.write(APP_LAUNCHER_SHARED_LOCK, '')
        commit = self.commit()
        for tag in ('build-101', LAUNCHER_PROD_TAG, 'build-411-test', LAUNCHER_TEST_TAG):
            self.git.git('tag', '-f', tag, commit)
        self.registry.digests.update({('openforis/app-launcher', '101'): LAUNCHER_PROD_DIGEST,
            ('openforis/app-launcher', '411-test'): LAUNCHER_TEST_DIGEST})
        return commit

    def app_launcher_scanners(self, results):
        output = self.root / 'build-logs/security'
        output.mkdir(parents=True, exist_ok=True)
        scratch = self.root / 'scanner-scratch'
        scratch.mkdir()
        fixture = ScannerFixture()
        real = Scanners(self.state, output, scratch)
        other_image = fixture.image

        def image(reference, insecure, artifact):
            digest = reference.rsplit('@', 1)[1]
            if digest not in results:
                return other_image(reference, insecure, artifact)
            payload = results[digest]
            if payload is None:
                raise CleanupError('Trivy failed')
            report = {'SchemaVersion': 2, 'ArtifactType': 'container_image', 'Metadata': {'ImageID': digest},
                'Results': payload}
            (output / (artifact + '.json')).write_text(json.dumps(report))
            with patch.object(real, 'command'):
                return real.image(reference, insecure, artifact)

        fixture.image = image
        return fixture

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
        with gzip.open(self.root / 'build-logs/security/findings.txt.gz', 'rt') as artifact:
            details = artifact.read()
        self.assertIn('production-candidate | clears this image finding', details)
        self.assertIn('lockfile clearance not evaluated', details)
        self.assertEqual(details.count(IMAGE['id']), 1)
        self.assertIn('openforis/gui:54-test', details)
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
        with gzip.open(self.root / 'build-logs/security/findings.txt.gz', 'rt') as artifact:
            self.assertIn('test-candidate | incomplete (clearance unknown)', artifact.read())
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
        self.assertEqual(locks['modules/worker/package-lock.json']['finding_count'], 0)
        self.assertEqual(locks[SHARED_LOCK]['finding_count'], 0)
        self.assertIn(('worker', 'worker'), scanners.locks)

    def test_empty_shared_lock_reports_the_exact_gap_and_uses_other_results(self):
        self.write(SHARED_LOCK, '')
        commit = self.commit()
        status, report, summary, console = self.run_nightly(ScannerFixture())
        error = f'{SHARED_LOCK}: Empty lockfile at {commit}'
        self.assertEqual(status, 1)
        self.assertEqual(report['incomplete_targets'], ['dev'])
        self.assertIn(error, summary)
        self.assertIn(error, console)
        self.assertEqual(report['lockfile_scans'][commit]['lockfiles'][LOCK]['finding_count'], 0)

    def test_blank_app_launcher_lock_uses_each_deployment_digest_and_exact_branch_commit(self):
        commit = self.publish_app_launcher_fixture()
        mixed = dict(SHARED_RESULT, Packages=SHARED_RESULT['Packages'] + OTHER_RESULT['Packages'],
            Vulnerabilities=SHARED_RESULT['Vulnerabilities'] + OTHER_RESULT['Vulnerabilities'])
        scanners = self.app_launcher_scanners({LAUNCHER_PROD_DIGEST: [mixed],
            LAUNCHER_TEST_DIGEST: [SHARED_RESULT]})
        status, report, summary, _ = self.run_nightly(scanners)
        self.assertEqual(status, 0)
        for target, digest in (('production-previous', LAUNCHER_PROD_DIGEST), ('test-current', LAUNCHER_TEST_DIGEST),
                ('dev', LAUNCHER_PROD_DIGEST)):
            with self.subTest(target=target):
                evidence = report['targets'][target]['lockfile_fallbacks'][APP_LAUNCHER_SHARED_LOCK]
                self.assertEqual(evidence['digest'], digest)
                self.assertEqual(evidence['package_count'], 1)
                self.assertIn(evidence['artifact'], summary)
                self.assertTrue((self.root / 'build-logs/security' / evidence['artifact']).is_file())
        self.assertTrue(report['lockfile_scans'][commit]['lockfiles'][APP_LAUNCHER_SHARED_LOCK]['requires_image_fallback'])
        self.assertIn('App-launcher shared dependencies covered by image', summary)
        self.assertIn('Findings in findings.txt.gz', summary)
        self.assertIn(('app-launcher', 'app-launcher'), scanners.locks)
        baseline = json.loads((self.state / 'last-complete.json').read_text())
        self.assertEqual(baseline['dev']['findings'], [[['GHSA-shared', 'koa', '3.0.0'], 'HIGH']])
        scan = report['image_scans'][LAUNCHER_PROD_DIGEST]['app_launcher_shared']
        self.assertEqual(scan, {'package_count': 1, 'finding_count': 1})

    def test_blank_lock_requires_successful_scan_with_shared_inventory_for_own_digest(self):
        commit = self.publish_app_launcher_fixture()
        results = {LAUNCHER_PROD_DIGEST: [SHARED_RESULT], LAUNCHER_TEST_DIGEST: [SHARED_RESULT]}
        scanners = self.app_launcher_scanners(results)
        self.assertEqual(self.run_nightly(scanners)[0], 0)
        baseline = json.loads((self.state / 'last-complete.json').read_text())['production-previous']
        for failure in (None, [OTHER_RESULT], [dict(SHARED_RESULT, Packages=[])]):
            with self.subTest(failure=failure):
                results[LAUNCHER_PROD_DIGEST] = failure
                status, report, summary, _ = self.run_nightly(scanners)
                self.assertEqual(status, 1)
                target = report['targets']['production-previous']
                self.assertNotIn('lockfile_fallbacks', target)
                self.assertIn(f'{APP_LAUNCHER_SHARED_LOCK}: Empty lockfile', summary)
                self.assertNotIn('error', report['lockfile_scans'][commit]['lockfiles']['modules/app-launcher/package-lock.json'])
                self.assertEqual(report['targets']['dev']['lockfile_fallbacks'][APP_LAUNCHER_SHARED_LOCK]['digest'],
                    LAUNCHER_TEST_DIGEST)
                self.assertEqual(json.loads((self.state / 'last-complete.json').read_text())['production-previous'], baseline)

    def test_branch_refuses_other_commits_then_audits_a_normal_app_launcher_lock(self):
        self.publish_app_launcher_fixture()
        self.write('modules/app-launcher/package.json', {'name': 'app-launcher', 'description': 'Unbuilt branch tip',
            'dependencies': {'sepal': '../../lib/js/shared'}})
        commit = self.commit()
        scanners = self.app_launcher_scanners({LAUNCHER_PROD_DIGEST: [SHARED_RESULT], LAUNCHER_TEST_DIGEST: [SHARED_RESULT]})
        status, report, _, _ = self.run_nightly(scanners)
        self.assertEqual(status, 1)
        self.assertEqual(report['incomplete_targets'], ['dev'])
        self.assertEqual(report['targets']['dev']['commit'], commit)

        self.write(APP_LAUNCHER_SHARED_LOCK, {'fixture': 'resolved-launcher'})
        commit = self.commit()
        status, report, _, _ = self.run_nightly(scanners)
        self.assertEqual(status, 0)
        self.assertIn(('resolved-launcher', 'sepal'), scanners.locks)
        self.assertIn('artifact', report['lockfile_scans'][commit]['lockfiles'][APP_LAUNCHER_SHARED_LOCK])
        self.assertNotIn('lockfile_fallbacks', report['targets']['dev'])

    def test_image_evidence_covers_only_the_known_zero_byte_lock(self):
        self.publish_app_launcher_fixture()
        scanners = self.app_launcher_scanners({LAUNCHER_PROD_DIGEST: [SHARED_RESULT], LAUNCHER_TEST_DIGEST: [SHARED_RESULT]})
        self.write(SHARED_LOCK, '')
        self.write(APP_LAUNCHER_SHARED_LOCK, ' \n')
        commit = self.commit()
        for tag in ('build-101', LAUNCHER_PROD_TAG):
            self.git.git('tag', '-f', tag, commit)
        status, report, summary, _ = self.run_nightly(scanners)
        self.assertEqual(status, 1)
        self.assertIn('dev', report['incomplete_targets'])
        self.assertNotIn('lockfile_fallbacks', report['targets']['dev'])
        self.assertIn(f'{APP_LAUNCHER_SHARED_LOCK}: Empty lockfile at {commit}', summary)
        self.assertIn(f'{SHARED_LOCK}: Empty lockfile at {commit}', summary)

    def test_large_result_has_a_short_summary_and_index_with_full_details_archived(self):
        scanners = ScannerFixture()
        findings = [dict(IMAGE, id=f'CVE-fixture-{index:04d}') for index in range(500)]
        scanners.image = lambda reference, *_: {'findings': findings if reference.endswith(OLD_DIGEST) else []}

        status, report, summary, _ = self.run_nightly(scanners)

        self.assertEqual(status, 0)
        self.assertIn('500 critical', summary)
        self.assertIn('CVE-fixture-0000', summary)
        self.assertNotIn('CVE-fixture-0499', summary)
        self.assertLess(len(summary.splitlines()), 50)
        scan = report['image_scans'][OLD_DIGEST]
        self.assertEqual(scan['finding_count'], 500)
        self.assertNotIn('findings', scan)
        self.assertEqual(scan['artifact'], 'scans/image-' + OLD_DIGEST[7:])
        with gzip.open(self.root / 'build-logs/security/findings.txt.gz', 'rt') as artifact:
            self.assertIn('CVE-fixture-0499', artifact.read())

    def test_summary_shows_the_production_images_and_fix_reported_for_each(self):
        candidate_digest = 'sha256:' + 'f' * 64
        self.registry.digests['openforis/retired', '9'] = ERROR_DIGEST
        self.registry.digests['openforis/gui', '101'] = candidate_digest
        by_digest = {
            OLD_DIGEST: dict(IMAGE, fixed=''),
            NEW_DIGEST: dict(IMAGE, severity='HIGH', fixed='1.2'),
            candidate_digest: dict(IMAGE, fixed='1.3'),
        }
        scanners = ScannerFixture()

        def image(reference, *_):
            finding = by_digest.get(reference.split('@')[1])
            return {'findings': [finding] if finding else []}

        scanners.image = image
        status, report, summary, _ = self.run_nightly(scanners)

        self.assertEqual(status, 0)
        lines = [line for line in summary.splitlines() if line.startswith('openssl 1.0 |')]
        self.assertIn('openforis/gui:9 (fix version unavailable)', lines[0])
        self.assertIn('openforis/worker:9 (reported fix 1.2)', lines[1])
        self.assertNotIn('1.3', '\n'.join(lines))
        self.assertIn(f'{LOCK} (reported fix 2.0)', summary)
        package = next(package for package in report['production_packages'] if package['package'] == 'openssl')
        self.assertEqual(package['advisories'], [{
            'id': IMAGE['id'], 'severity': 'CRITICAL', 'fixed': '', 'locations': ['openforis/gui:9'],
        }])

    def test_summary_groups_identical_production_findings_only_when_they_share_a_layer(self):
        self.registry.digests['openforis/retired', '9'] = ERROR_DIGEST
        shared_layer = 'sha256:' + '3' * 64
        scanners = ScannerFixture()

        def image(reference, *_):
            digest = reference.split('@')[1]
            if digest not in (OLD_DIGEST, NEW_DIGEST):
                return {'findings': []}
            return {'findings': [dict(IMAGE, layer=shared_layer),
                dict(IMAGE, id='CVE-second-shared', layer=shared_layer, fixed=''),
                dict(IMAGE, id='CVE-shared-high', layer=shared_layer, severity='HIGH', fixed='1.3'),
                dict(IMAGE, id='CVE-separate', layer=digest), dict(IMAGE, id='CVE-unattributed')]}

        scanners.image = image
        status, report, summary, _ = self.run_nightly(scanners)

        self.assertEqual(status, 0)
        images = 'openforis/gui:9 + openforis/worker:9'
        self.assertIn(f'{images} | 2 critical, 1 high', summary)
        self.assertIn('openforis/gui:9 (critical: reported fix 1.1, some unavailable / high: reported fix 1.3)', summary)
        self.assertIn(f'| layer {shared_layer[7:19]} | {IMAGE["id"]}, CVE-second-shared, CVE-shared-high', summary)
        shared = next(package for package in report['production_packages'] if package.get('layer') == shared_layer)
        self.assertEqual(shared['critical'], 2)
        self.assertEqual(shared['high'], 1)
        self.assertEqual([advisory['id'] for advisory in shared['advisories']],
            [IMAGE['id'], 'CVE-second-shared', 'CVE-shared-high'])
        self.assertTrue(all(advisory['locations'] == images.split(' + ') for advisory in shared['advisories']))
        self.assertTrue(all(len(item['locations']) == 1 for package in report['production_packages']
            if package.get('layer') != shared_layer for item in package['advisories']))
        with gzip.open(self.root / 'build-logs/security/findings.txt.gz', 'rt') as artifact:
            details = artifact.read()
        self.assertIn(f'Shared image layer: {images}', details)
        second = details.split('CVE-second-shared openssl 1.0 [CRITICAL]', 1)[1]
        self.assertIn(f'openforis/gui:9 [CRITICAL] | fix version unavailable | image layer {shared_layer}',
            second.split('\nCVE-', 1)[0])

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
        with gzip.open(self.root / 'build-logs/security/findings.txt.gz', 'rt') as artifact:
            self.assertIn('  production-previous [build 9', artifact.read())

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
