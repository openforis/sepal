"""Test defaults and scheduling for the seeded Jenkins build jobs."""
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

JOBS = Path(__file__).resolve().parent.parent / 'config' / 'jobs'
SKIP_TESTS = './/hudson.model.BooleanParameterDefinition[name="SKIP_TESTS"]'


class BuildJobTest(unittest.TestCase):
    def test_regular_builds_run_tests_by_default(self):
        for name in ('Sepal', 'Sepal-test', 'Sepal-hotfix'):
            with self.subTest(job=name):
                self.assertEqual(job(name).findtext(SKIP_TESTS + '/defaultValue'), 'false')

    def test_weekly_job_runs_clean_tests_on_dev_and_only_archives_logs(self):
        weekly = job('Sepal-weekly')
        self.assertEqual(weekly.findtext('scm/branches/hudson.plugins.git.BranchSpec/name'), '*/dev')
        self.assertEqual(weekly.findtext('disabled'), 'false')
        self.assertEqual(weekly.findtext('triggers/hudson.triggers.TimerTrigger/spec'), 'TZ=UTC\nH 2 * * 6')
        self.assertEqual(weekly.findtext('builders/hudson.tasks.Shell/command'),
            'sepal-build "${BUILD_NUMBER}-weekly" --clean --test-only')
        self.assertIsNone(weekly.find(SKIP_TESTS))
        publishers = list(weekly.find('publishers'))
        self.assertEqual([publisher.tag for publisher in publishers], ['hudson.tasks.ArtifactArchiver'])
        self.assertEqual(publishers[0].findtext('artifacts'), 'build-logs/**')
        self.assertEqual(publishers[0].findtext('onlyIfSuccessful'), 'false')

    def test_registry_cleanup_applies_on_the_saturday_schedule(self):
        cleanup = job('Sepal-cleanup')
        self.assertEqual(cleanup.findtext('disabled'), 'false')
        self.assertEqual(cleanup.findtext('triggers/hudson.triggers.TimerTrigger/spec'), 'TZ=UTC\nH 1 * * 6')
        self.assertEqual(
            cleanup.findtext('.//hudson.model.BooleanParameterDefinition[name="DRY_RUN"]/defaultValue'), 'false')

    def test_security_is_a_standalone_nightly_job_with_artifacts_on_failure(self):
        security = job('Sepal-security')
        self.assertEqual(security.findtext('triggers/hudson.triggers.TimerTrigger/spec'), 'TZ=UTC\nH 20 * * *')
        self.assertEqual(security.findtext('concurrentBuild'), 'false')
        self.assertEqual(security.find('scm').get('class'), 'hudson.scm.NullSCM')
        self.assertIn('security_scan.py --origin git@github.com:openforis-sepal/sepal-private.git --redis redis:6',
            security.findtext('builders/hudson.tasks.Shell/command'))
        publishers = list(security.find('publishers'))
        self.assertEqual([publisher.tag for publisher in publishers], ['hudson.tasks.ArtifactArchiver'])
        self.assertEqual(publishers[0].findtext('artifacts'), 'build-logs/security/**')
        self.assertEqual(publishers[0].findtext('onlyIfSuccessful'), 'false')


def job(name):
    return ET.parse(JOBS / name / 'config.xml').getroot()


if __name__ == '__main__':
    unittest.main()
