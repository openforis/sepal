import os
import pty
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest

# deploy.sh run against a stand-in ansible-playbook, which records each playbook as it starts and ends

SEPAL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

PREPARE = ['deploy-prepare-sepal.yml', 'deploy-prepare-sepal-apps.yml', 'deploy-prepare-sepal-storage.yml']
RUN_APPS_AND_STORAGE = ['deploy-run-sepal-apps.yml', 'deploy-run-sepal-storage.yml']
RUN_MAIN = 'deploy-run-sepal.yml'
RUN = [RUN_MAIN] + RUN_APPS_AND_STORAGE
RUN_GUI = 'deploy-run-gui.yml'


class DeployTest(unittest.TestCase):

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.deploy = deploy_copy(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_every_host_is_prepared_at_once_before_any_container_is_run(self):
        result = self.deploy.run('1234')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.deploy.events()
        last_prepare_start = max(events.index(('start', playbook)) for playbook in PREPARE)
        first_prepare_end = min(events.index(('end', playbook)) for playbook in PREPARE)
        last_prepare_end = max(events.index(('end', playbook)) for playbook in PREPARE)
        first_run_start = min(index for index, (event, playbook) in enumerate(events)
                              if event == 'start' and playbook.startswith('deploy-run-'))
        self.assertLess(last_prepare_start, first_prepare_end, events)
        self.assertLess(last_prepare_end, first_run_start, events)

    def test_every_host_runs_its_containers_at_once(self):
        result = self.deploy.run('1234')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.deploy.events()
        last_run_start = max(events.index(('start', playbook)) for playbook in RUN)
        first_run_end = min(events.index(('end', playbook)) for playbook in RUN)
        self.assertLess(last_run_start, first_run_end, events)

    def test_the_gui_runs_last_once_every_host_runs_the_rest(self):
        result = self.deploy.run('1234')

        self.assertEqual(result.returncode, 0, result.stdout)
        events = self.deploy.events()
        self.assertEqual(events[-2:], [('start', RUN_GUI), ('end', RUN_GUI)])
        for playbook in RUN:
            self.assertIn(('end', playbook), events)

    def test_the_apps_and_storage_hosts_join_the_swarm_with_the_main_hosts_token(self):
        result = self.deploy.run('1234')

        self.assertEqual(result.returncode, 0, result.stdout)
        for playbook in RUN_APPS_AND_STORAGE:
            self.assertIn(f'swarm_token={SWARM_TOKEN}', self.deploy.arguments(playbook))

    def test_a_failed_prepare_runs_no_container(self):
        self.deploy.failing('deploy-prepare-sepal-storage.yml')

        result = self.deploy.run('1234')

        self.assertNotEqual(result.returncode, 0)
        events = self.deploy.events()
        self.assertEqual([playbook for _, playbook in events if playbook.startswith('deploy-run-')], [], events)

    def test_on_a_terminal_parallel_playbooks_keep_their_colors(self):
        self.deploy.run('1234', terminal=True)

        for playbook in PREPARE + RUN_APPS_AND_STORAGE:
            self.assertIn('color=true', self.deploy.arguments(playbook), playbook)

    def test_off_a_terminal_playbooks_print_no_colors(self):
        self.deploy.run('1234')

        for playbook in PREPARE + RUN_APPS_AND_STORAGE:
            self.assertNotIn('color=true', self.deploy.arguments(playbook), playbook)

    def test_a_failed_host_says_the_deploy_stops_once_the_others_finish(self):
        self.deploy.failing('deploy-prepare-sepal-storage.yml')

        result = self.deploy.run('1234')

        self.assertIn('[storage] Failed: the deploy stops once every host running this step finishes', result.stdout)

    def test_a_failed_run_on_any_host_leaves_the_gui_unchanged(self):
        self.deploy.failing('deploy-run-sepal-apps.yml')

        result = self.deploy.run('1234')

        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn(('start', RUN_GUI), self.deploy.events())

    def test_a_subset_deploy_prepares_and_runs_the_main_host_only(self):
        result = self.deploy.run('1234', 'gateway', 'gui')

        self.assertEqual(result.returncode, 0, result.stdout)
        started = [playbook for event, playbook in self.deploy.events()
                   if event == 'start' and playbook != 'amazon-linux-release.yml']
        self.assertEqual(started, ['deploy-prepare-sepal.yml', RUN_MAIN, RUN_GUI])
        for playbook in started:
            self.assertIn('{"module":"gateway"},{"module":"gui"}', self.deploy.arguments(playbook))

    def test_each_output_line_of_a_playbook_names_its_host(self):
        result = self.deploy.run('1234')

        for line in ['[main] ran amazon-linux-release.yml', '[apps] ran amazon-linux-release.yml',
                     '[storage] ran amazon-linux-release.yml', '[storage] ran deploy-prepare-sepal-storage.yml',
                     '[apps] ran deploy-run-sepal-apps.yml', '[main] ran deploy-run-sepal.yml',
                     '[main] ran deploy-run-gui.yml']:
            self.assertIn(line, [untimed(output) for output in result.stdout.splitlines()])

    def test_each_output_line_starts_with_its_time(self):
        result = self.deploy.run('1234')

        lines = result.stdout.splitlines()
        self.assertTrue(lines)
        for line in lines:
            self.assertRegex(line, TIMESTAMP)

    def test_a_deploy_ends_with_its_total_time(self):
        result = self.deploy.run('1234')

        self.assertRegex(untimed(result.stdout.splitlines()[-1]), r'^Deployed in \d+m\d\ds$')

    def test_a_failed_deploy_ends_with_the_time_it_took(self):
        self.deploy.failing('deploy-run-sepal-apps.yml')

        result = self.deploy.run('1234')

        self.assertRegex(untimed(result.stdout.splitlines()[-1]), r'^Deploy failed after \d+m\d\ds$')

    def test_on_a_terminal_each_time_is_cyan(self):
        result = self.deploy.run('1234', terminal=True)

        lines = result.stdout.splitlines()
        self.assertTrue(lines)
        for line in lines:
            self.assertRegex(line, r'^\x1b\[36m\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\x1b\[0m ')

    def test_the_failure_of_a_host_starts_with_its_time(self):
        self.deploy.failing('deploy-prepare-sepal-storage.yml')

        result = self.deploy.run('1234')

        self.assertRegex(result.stdout, TIMESTAMP.pattern.replace('^', '(?m)^') + r'\[storage\] Failed:')

    def test_a_host_behind_the_amazon_linux_release_prepares_nothing(self):
        self.deploy.failing('amazon-linux-release.yml')

        result = self.deploy.run('1234')

        self.assertNotEqual(result.returncode, 0)
        events = self.deploy.events()
        self.assertEqual([playbook for _, playbook in events if playbook.startswith('deploy-')], [], events)


SWARM_TOKEN = 'SWMTKN-1-test'
TIMESTAMP = re.compile(r'^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d ')


def untimed(line):
    return TIMESTAMP.sub('', line)


ANSIBLE_PLAYBOOK = textwrap.dedent('''\
    #!/usr/bin/env bash
    playbook=$1
    echo "start $playbook" >> "$EVENTS"
    printf '%s\\n' "$@" > "$ARGUMENTS/$playbook"
    echo "color=${ANSIBLE_FORCE_COLOR:-}" >> "$ARGUMENTS/$playbook"
    # The playbooks of a step wait for one another, so run one after the other they would never all have started
    step=$(grep -oE '^deploy-(prepare|run)-' <<< "$playbook")
    if [[ -n $step && $playbook != deploy-run-gui.yml ]]; then
        for _ in $(seq 100); do
            (( $(grep -v '^start deploy-run-gui' "$EVENTS" | grep -c "^start $step") == HOSTS )) && break
            sleep 0.05
        done
    fi
    if [[ $playbook == deploy-prepare-sepal.yml ]]; then
        token_file=$(grep -oE 'swarm_token_file=[^ ]+' <<< "$*" | cut -d= -f2)
        printf '%s' "$SWARM_TOKEN" > "$token_file"
    fi
    echo "ran $playbook"
    echo "end $playbook" >> "$EVENTS"
    [[ $playbook != "$FAILING" ]]
''')


class DeployCopy:
    """deploy.sh in a copy of its directory, with stand-ins for what reaches AWS"""

    def __init__(self, root):
        self.root = root
        self.sepal = os.path.join(root, 'aws', 'sepal')
        self.bin = os.path.join(root, 'bin')
        self.config = os.path.join(root, 'config')
        self.events_file = os.path.join(root, 'events')
        self.arguments_dir = os.path.join(root, 'arguments')
        self.failing_playbook = ''

    def failing(self, playbook):
        self.failing_playbook = playbook

    def run(self, *args, terminal=False):
        env = {name: value for name, value in os.environ.items()
               if name not in ['AWS_COMMON', 'ANSIBLE_FORCE_COLOR']}
        env.update(PATH=f'{self.bin}:{os.environ["PATH"]}',
                   EVENTS=self.events_file,
                   ARGUMENTS=self.arguments_dir,
                   SWARM_TOKEN=SWARM_TOKEN,
                   FAILING=self.failing_playbook,
                   HOSTS='1' if len(args) > 1 else '3')
        command = ['bash', os.path.join(self.sepal, 'deploy.sh'), args[0], self.config, *args[1:]]
        if terminal:
            return run_on_terminal(command, env)
        return subprocess.run(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)

    def events(self):
        with open(self.events_file) as file:
            return [tuple(line.split()) for line in file]

    def arguments(self, playbook):
        with open(os.path.join(self.arguments_dir, playbook)) as file:
            return file.read()


def run_on_terminal(command, env):
    controller, terminal = pty.openpty()
    process = subprocess.Popen(command, env=env, stdout=terminal, stderr=terminal)
    os.close(terminal)
    output = b''
    while True:
        try:
            chunk = os.read(controller, 4096)
        except OSError:
            break
        if not chunk:
            break
        output += chunk
    os.close(controller)
    process.wait(timeout=60)
    return subprocess.CompletedProcess(command, process.returncode, output.decode())


def deploy_copy(root):
    deploy = DeployCopy(root)
    os.makedirs(os.path.join(deploy.sepal, 'worker-ami'))
    for script in ['deploy.sh', 'output.sh']:
        shutil.copy(os.path.join(SEPAL_DIR, script), deploy.sepal)
    write(os.path.join(deploy.sepal, 'worker-ami', 'worker_ami.py'),
          'import sys\nprint("ami-hash" if sys.argv[1] == "hash" else "1200")\n')
    write(os.path.join(root, 'aws', 'inventory.sh'), 'echo "inventory-$1"\n', executable=True)
    write(os.path.join(deploy.bin, 'ansible-playbook'), ANSIBLE_PLAYBOOK, executable=True)
    write(os.path.join(deploy.config, 'env'), '')
    write(os.path.join(root, 'aws-common', 'env'), '')
    os.makedirs(deploy.arguments_dir)
    return deploy


def write(path, content, executable=False):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w') as file:
        file.write(content)
    if executable:
        os.chmod(path, 0o755)


if __name__ == '__main__':
    unittest.main()
