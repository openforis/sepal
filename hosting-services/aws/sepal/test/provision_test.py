import os
import re
import signal
import shutil
import subprocess
import tempfile
import textwrap
import time
import unittest

# provision.sh and build-worker-ami.sh run against stand-ins for ansible-playbook, packer and curl, which record each
# playbook as it starts and ends

SEPAL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
TIMESTAMP = re.compile(r'^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ')
STAMP = re.compile(TIMESTAMP.pattern + r'\[provision\] ')
INSTANCES = ['provision-sepal.yml', 'provision-sepal-storage.yml', 'provision-sepal-apps.yml']


class ProvisionTest(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.scripts = ScriptsCopy(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_the_instances_and_the_worker_ami_are_provisioned_at_once_after_the_common_groups(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.scripts.events()
        parallel = INSTANCES + ['packer']
        first_start = min(events.index(('start', name)) for name in parallel)
        last_start = max(events.index(('start', name)) for name in parallel)
        first_end = min(events.index(('end', name)) for name in parallel)
        self.assertLess(events.index(('end', 'provision-common.yml')), first_start, events)
        self.assertLess(last_start, first_end, events)

    def test_a_sequential_provision_runs_one_playbook_at_a_time(self):
        self.scripts.without_worker_ami()
        self.scripts.sequential()

        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.scripts.events()
        self.assertEqual([event for event, _ in events], ['start', 'end'] * (len(events) // 2), events)

    def test_each_host_mounts_its_volumes_once_its_instance_runs(self):
        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.scripts.events()
        self.assertLess(events.index(('end', 'provision-sepal.yml')), events.index(('start', 'mount-ebs.yml')))
        self.assertLess(events.index(('end', 'provision-sepal-storage.yml')),
                        events.index(('start', 'mount-ebs-storage.yml')))

    def test_the_security_groups_and_efs_are_set_up_last_once_every_host_is_provisioned(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.scripts.events()
        self.assertEqual([name for _, name in events[-4:]],
                         ['provision-security-groups.yml'] * 2 + ['configure-efs.yml'] * 2, events)

    def test_a_worker_ami_of_the_same_content_is_reused(self):
        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertNotIn(('start', 'packer'), self.scripts.events())
        self.assertIn('Reusing worker AMI 1200 (hash ami-hash)', untimed_lines(result))

    def test_a_failed_host_lets_the_worker_ami_build_finish_and_sets_up_nothing_after(self):
        self.scripts.without_worker_ami()
        self.scripts.failing('provision-sepal-apps.yml')

        result = self.scripts.run('provision.sh')

        self.assertNotEqual(result.returncode, 0)
        events = self.scripts.events()
        self.assertIn(('end', 'packer'), events)
        self.assertNotIn(('start', 'provision-security-groups.yml'), events)

    def test_ctrl_c_lets_the_worker_ami_build_clean_up_before_provisioning_stops(self):
        self.scripts.without_worker_ami()
        self.scripts.hanging('packer')

        result = self.scripts.interrupt('provision.sh', once_started='packer')

        events = self.scripts.events()
        self.assertIn(('interrupted', 'packer'), events)
        self.assertIn('[ami] packer cleaned up', untimed_lines(result))
        self.assertNotIn(('start', 'provision-security-groups.yml'), events)
        self.assertRegex(untimed_lines(result)[-1], r'^Provision failed after \d+m\d\ds$')

    def test_each_line_of_a_host_or_the_worker_ami_names_it(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('provision.sh')

        lines = untimed_lines(result)
        for line in ['[main] ran provision-sepal.yml', '[main] ran mount-ebs.yml', '[storage] ran mount-ebs-storage.yml',
                     '[apps] ran provision-sepal-apps.yml', '[ami] packer built the worker AMI',
                     '[main] ran provision-security-groups.yml', '[main] ran configure-efs.yml']:
            self.assertIn(line, lines)
        self.assertTrue(any(re.match(r'^\[ami\] Built the worker AMI in \d+m\d\ds$', line) for line in lines), lines)

    def test_each_provision_line_starts_with_its_time_and_the_provision_phase_once(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('provision.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        for line in result.stdout.splitlines():
            self.assertRegex(line, STAMP)
            self.assertNotRegex(untimed(line), TIMESTAMP)

    def test_a_provision_ends_with_its_total_time(self):
        result = self.scripts.run('provision.sh')

        self.assertRegex(untimed_lines(result)[-1], r'^Provisioned in \d+m\d\ds$')

    def test_a_failed_provision_ends_with_the_time_it_took(self):
        self.scripts.failing('provision-sepal-apps.yml')

        result = self.scripts.run('provision.sh')

        self.assertNotEqual(result.returncode, 0)
        self.assertRegex(untimed_lines(result)[-1], r'^Provision failed after \d+m\d\ds$')

    def test_each_worker_ami_build_line_starts_with_its_time_and_the_provision_phase(self):
        self.scripts.without_worker_ami()

        result = self.scripts.run('build-worker-ami.sh')

        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn('packer built the worker AMI', untimed_lines(result))
        for line in result.stdout.splitlines():
            self.assertRegex(line, STAMP)
        self.assertRegex(untimed_lines(result)[-1], r'^Built the worker AMI in \d+m\d\ds$')


def untimed(line):
    return STAMP.sub('', line)


def untimed_lines(result):
    return [untimed(line) for line in result.stdout.splitlines()]


# What runs in parallel waits for the rest, so run one after the other they would never all have started
STAND_IN = textwrap.dedent('''\
    #!/usr/bin/env bash
    name=${1:-packer}
    [[ $name == build ]] && name=packer
    echo "start $name" >> "$EVENTS"
    if [[ " $CONCURRENT " == *" $name "* ]]; then
        for _ in $(seq 100); do
            (( $(grep -cE "^start ($(tr ' ' '|' <<< "$CONCURRENT"))$" "$EVENTS") == $(wc -w <<< "$CONCURRENT") )) && break
            sleep 0.05
        done
    fi
    # Cleans up when interrupted, as packer removes its builder instance
    if [[ $name == "$HANGING" ]]; then
        trap 'sleep 1; echo "interrupted $name" >> "$EVENTS"; echo "$name cleaned up"; exit 1' INT
        while true; do sleep 0.1; done
    fi
    [[ $name == packer ]] && echo "packer built the worker AMI" || echo "ran $name"
    echo "end $name" >> "$EVENTS"
    [[ $name != "$FAILING" ]]
''')


class ScriptsCopy:
    """The provisioning scripts in a copy of their directory, with stand-ins for what reaches AWS"""

    def __init__(self, root):
        self.sepal = os.path.join(root, 'aws', 'sepal')
        self.bin = os.path.join(root, 'bin')
        self.config = os.path.join(root, 'config')
        self.events_file = os.path.join(root, 'events')
        self.failing_playbook = ''
        self.hanging_playbook = ''
        self.one_at_a_time = False
        self.worker_ami = '1200'
        os.makedirs(os.path.join(self.sepal, 'worker-ami'))
        for script in ['provision.sh', 'build-worker-ami.sh', 'common.sh']:
            shutil.copy(os.path.join(SEPAL_DIR, script), self.sepal)
        write(os.path.join(self.sepal, 'worker-ami', 'worker_ami.py'),
              'import os, sys\nprint("ami-hash" if sys.argv[1] == "hash" else os.environ["WORKER_AMI"])\n')
        write(os.path.join(root, 'aws', 'inventory.sh'), 'echo "inventory-$1"\n', executable=True)
        write(os.path.join(self.bin, 'ansible-playbook'), STAND_IN, executable=True)
        write(os.path.join(self.bin, 'packer'), STAND_IN, executable=True)
        write(os.path.join(self.bin, 'curl'), '#!/usr/bin/env bash\necho 192.0.2.1\n', executable=True)
        write(os.path.join(self.config, 'env'), '')

    def failing(self, playbook):
        self.failing_playbook = playbook

    def hanging(self, playbook):
        self.hanging_playbook = playbook

    def sequential(self):
        self.one_at_a_time = True

    def without_worker_ami(self):
        self.worker_ami = ''

    def run(self, script):
        return subprocess.run(self.command(script), env=self.env(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              text=True, timeout=60)

    def interrupt(self, script, once_started):
        """Ctrl-C, as a terminal sends it to its foreground process group, once a playbook started"""
        process = subprocess.Popen(self.command(script), env=self.env(), stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True, start_new_session=True)
        for _ in range(200):
            if os.path.exists(self.events_file) and ('start', once_started) in self.events():
                break
            time.sleep(0.05)
        time.sleep(0.2)
        os.killpg(process.pid, signal.SIGINT)
        stdout, _ = process.communicate(timeout=30)
        return subprocess.CompletedProcess(process.args, process.returncode, stdout)

    def command(self, script):
        return ['bash', os.path.join(self.sepal, script), '1234', self.config]

    def env(self):
        parallel = [] if self.one_at_a_time else INSTANCES + (['packer'] if not self.worker_ami else [])
        env = {name: value for name, value in os.environ.items()
               if name not in ['ANSIBLE_FORCE_COLOR', 'SEPAL_COLOR', 'SEPAL_TIMED', 'SEPAL_SEQUENTIAL']}
        env.update(PATH=f'{self.bin}:{os.environ["PATH"]}', EVENTS=self.events_file, FAILING=self.failing_playbook,
                   HANGING=self.hanging_playbook, WORKER_AMI=self.worker_ami, CONCURRENT=' '.join(parallel))
        if self.one_at_a_time:
            env.update(SEPAL_SEQUENTIAL='true')
        return env

    def events(self):
        with open(self.events_file) as file:
            return [tuple(line.split()) for line in file]


def write(path, content, executable=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as file:
        file.write(content)
    if executable:
        os.chmod(path, 0o755)


if __name__ == '__main__':
    unittest.main()
