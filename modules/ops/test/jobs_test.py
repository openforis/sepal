"""Test defaults and scheduling for the seeded Jenkins build jobs."""
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

JOBS = Path(__file__).resolve().parent.parent / 'config' / 'jobs'
SKIP_TESTS = './/hudson.model.BooleanParameterDefinition[name="SKIP_TESTS"]'
# The settings the weekly job has of its own, by their paths in the job configuration
WEEKLY = {
    'disabled': 'true',
    'triggers/hudson.triggers.TimerTrigger/spec': 'TZ=UTC\nH 2 * * 6',
    'builders/hudson.tasks.Shell/command': 'sepal-build "${BUILD_NUMBER}-weekly" --clean',
    'publishers/hudson.plugins.git.GitPublisher/tagsToPush/hudson.plugins.git.GitPublisher_-TagToPush/tagName':
        'build-${BUILD_NUMBER}-weekly',
    SKIP_TESTS + '/defaultValue': 'false',
}
OWN = ['description', 'triggers', SKIP_TESTS + '/description']


class BuildJobTest(unittest.TestCase):
    def test_regular_builds_run_tests_by_default(self):
        for name in ('Sepal', 'Sepal-test', 'Sepal-hotfix'):
            with self.subTest(job=name):
                self.assertEqual(job(name).findtext(SKIP_TESTS + '/defaultValue'), 'false')

    def test_weekly_job_is_a_disabled_scheduled_clean_build_with_its_own_tag(self):
        weekly = job('Sepal-weekly')
        self.assertEqual({path: weekly.findtext(path) for path in WEEKLY}, WEEKLY)

    def test_weekly_job_builds_dev_as_sepal_test_does_with_the_same_logs_retention_and_tag_publishing(self):
        weekly, test = job('Sepal-weekly'), job('Sepal-test')
        for config in weekly, test:
            for path in [*WEEKLY, *OWN]:
                remove(config, path)
        self.assertEqual(ET.tostring(weekly, encoding='unicode'), ET.tostring(test, encoding='unicode'))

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


def remove(config, path):
    element = config.find(path)
    if element is not None:
        config.find(path + '/..').remove(element)


if __name__ == '__main__':
    unittest.main()
