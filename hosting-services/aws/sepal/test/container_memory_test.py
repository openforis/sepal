import glob
import os
import re
import unittest

import yaml

SEPAL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
MODULES_DIR = os.path.join(SEPAL_DIR, '..', '..', '..', 'modules')
OPERATIONS_DIR = os.path.join(SEPAL_DIR, '..', 'operations')

# Images only: their containers are never started from these compose files
BUILD_ONLY = {'sandbox', 'sandbox-base', 'task'}

LIMIT = '${CONTAINER_MEMORY_LIMIT:-0}'
HALF = r'/ 2'
FOUR_FIFTHS = r'\* 0\.8'
HOST_SHARES = {
    os.path.join(SEPAL_DIR, 'deploy-prepare-sepal.yml'): HALF,
    os.path.join(SEPAL_DIR, 'deploy-prepare-sepal-apps.yml'): HALF,
    os.path.join(SEPAL_DIR, 'deploy-prepare-sepal-storage.yml'): FOUR_FIFTHS,
    os.path.join(OPERATIONS_DIR, 'deploy.yml'): HALF,
}


class ContainerMemoryTest(unittest.TestCase):

    def test_every_service_takes_the_container_memory_limit(self):
        files = glob.glob(os.path.join(MODULES_DIR, '*', 'docker-compose.yml'))
        self.assertTrue(files)
        for file in files:
            if os.path.basename(os.path.dirname(file)) in BUILD_ONLY:
                continue
            for name, service in compose(file)['services'].items():
                with self.subTest(file=os.path.relpath(file, MODULES_DIR), service=name):
                    self.assertEqual(service.get('mem_limit'), LIMIT)

    def test_every_host_sets_the_limit_to_its_share_of_memory(self):
        for playbook, share in HOST_SHARES.items():
            with self.subTest(playbook=os.path.relpath(playbook, SEPAL_DIR)):
                with open(playbook) as file:
                    self.assertRegex(file.read(), re.compile(
                        r"^\s*CONTAINER_MEMORY_LIMIT=\{\{ \(ansible_facts\['memtotal_mb'\] " + share + r'\) \| int \}\}m$',
                        re.MULTILINE))

    def test_every_host_gathers_its_memory_total(self):
        for playbook in HOST_SHARES:
            with self.subTest(playbook=os.path.relpath(playbook, SEPAL_DIR)):
                play = load_yaml(playbook)[0]
                subset = play.get('gather_subset', ['all'])
                self.assertTrue(play.get('gather_facts', True))
                self.assertTrue('all' in subset or 'hardware' in subset, 'memtotal_mb needs hardware facts')


def compose(file):
    return load_yaml(file)


def load_yaml(file):
    with open(file) as f:
        return yaml.safe_load(f)


if __name__ == '__main__':
    unittest.main()
