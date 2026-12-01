import os
import re
import shutil
import subprocess
import tempfile
import unittest

# provision.sh and build-worker-ami.sh run against stand-ins for ansible-playbook, packer and curl

SEPAL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
TIMESTAMP = re.compile(r'^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ')


class ProvisionTest(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.scripts = ScriptsCopy(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_each_provision_line_starts_with_its_time_once(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn('ran provision-sepal.yml', untimed_lines(result))
        self.assertIn('packer built the worker AMI', untimed_lines(result))
        for line in result.stdout.splitlines():
            self.assertRegex(line, TIMESTAMP)
            self.assertNotRegex(untimed(line), TIMESTAMP)

    def test_a_provision_ends_with_its_total_time(self):
        result = self.scripts.run('provision.sh')

        self.assertRegex(untimed_lines(result)[-1], r'^Provisioned in \d+m\d\ds$')

    def test_a_failed_provision_ends_with_the_time_it_took(self):
        self.scripts.failing('provision-sepal-apps.yml')

        result = self.scripts.run('provision.sh')

        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(untimed_lines(result)[-1], r'^Provision failed after \d+m\d\ds$')

    def test_each_worker_ami_build_line_starts_with_its_time(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('build-worker-ami.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn('packer built the worker AMI', untimed_lines(result))
        for line in result.stdout.splitlines():
            self.assertRegex(line, TIMESTAMP)
        self.assertRegex(untimed_lines(result)[-1], r'^Built the worker AMI in \d+m\d\ds$')


def untimed(line):
    return TIMESTAMP.sub('', line)


def untimed_lines(result):
    return [untimed(line) for line in result.stdout.splitlines()]


class ScriptsCopy:
    """The provisioning scripts in a copy of their directory, with stand-ins for what reaches AWS"""

    def __init__(self, root):
        self.sepal = os.path.join(root, 'aws', 'sepal')
        self.bin = os.path.join(root, 'bin')
        self.config = os.path.join(root, 'config')
        self.failing_playbook = ''
        self.worker_ami = '1200'
        os.makedirs(os.path.join(self.sepal, 'worker-ami'))
        for script in ['provision.sh', 'build-worker-ami.sh', 'output.sh']:
            shutil.copy(os.path.join(SEPAL_DIR, script), self.sepal)
        write(os.path.join(self.sepal, 'worker-ami', 'worker_ami.py'),
              'import os, sys\nprint("ami-hash" if sys.argv[1] == "hash" else os.environ["WORKER_AMI"])\n')
        write(os.path.join(root, 'aws', 'inventory.sh'), 'echo "inventory-$1"\n', executable=True)
        write(os.path.join(self.bin, 'ansible-playbook'),
              '#!/usr/bin/env bash\necho "ran $1"\n[[ $1 != "$FAILING" ]]\n', executable=True)
        write(os.path.join(self.bin, 'packer'), '#!/usr/bin/env bash\necho "packer built the worker AMI"\n',
              executable=True)
        write(os.path.join(self.bin, 'curl'), '#!/usr/bin/env bash\necho 192.0.2.1\n', executable=True)
        write(os.path.join(self.config, 'env'), '')

    def failing(self, playbook):
        self.failing_playbook = playbook

    def without_worker_ami(self):
        self.worker_ami = ''

    def run(self, script):
        env = dict(os.environ, PATH=f'{self.bin}:{os.environ["PATH"]}', FAILING=self.failing_playbook,
                   WORKER_AMI=self.worker_ami)
        return subprocess.run(['bash', os.path.join(self.sepal, script), '1234', self.config],
                              env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)


def write(path, content, executable=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as file:
        file.write(content)
    if executable:
        os.chmod(path, 0o755)


if __name__ == '__main__':
    unittest.main()
