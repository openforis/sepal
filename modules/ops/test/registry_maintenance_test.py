import os
from pathlib import Path
import subprocess
import sys
import tempfile
import shutil
import select
import signal
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'script'))
from registry_cleanup import CleanupError, CleanupPlan
from registry_maintenance import GitTags, MAINTENANCE, cleanup, marker_age, protect_run, recover


class CoordinationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / 'checkout'
        self.repo.mkdir()
        self.git_command('init', '--bare', '--quiet', str(self.root / 'origin'))
        self.git_command('init', '--quiet', str(self.repo))
        self.git_command('config', 'user.name', 'Fixture')
        self.git_command('config', 'user.email', 'fixture@example.invalid')
        self.git_command('remote', 'add', 'origin', str(self.root / 'origin'))
        script = self.repo / 'modules/ops/script/build-and-push-images.sh'
        script.parent.mkdir(parents=True)
        script.write_text('push gui\npush gateway\n')
        self.git_command('add', '.')
        self.git_command('commit', '--quiet', '-m', 'fixture')
        self.sha = self.git_command('rev-parse', 'HEAD').strip()
        self.git_command('push', '--quiet', 'origin', 'HEAD:refs/tags/build-2')
        self.tags = GitTags(self.repo)
        self.ran = self.root / 'ran'
        self.command = [sys.executable, '-c', f'from pathlib import Path; Path({str(self.ran)!r}).touch()']

    def git_command(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], stderr=subprocess.PIPE, text=True)

    def test_a_successful_deploy_records_before_releasing_protection(self):
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, self.command), 0)
        refs = self.tags.read()
        self.assertTrue(self.ran.exists())
        self.assertTrue(any(t.startswith('deployed/prod/') and t.endswith('/2') for t in refs))
        self.assertFalse(any(t.startswith('deploying/') for t in refs))

    def test_a_pull_only_success_releases_its_marker_without_recording_a_deployment(self):
        self.assertEqual(protect_run(self.tags, 'test', '2', False, self.command), 0)
        self.assertEqual(self.tags.read(), {'build-2': self.sha})

    def test_a_recorded_deploy_releases_earlier_markers_of_its_environment(self):
        earlier = ['deploying/prod/20261201T000000.000000Z/2/old', 'deploying/prod/20261201T000000Z/2']
        kept = ['deploying/test/20261201T000000.000000Z/2/other', 'deploying/prod/unknown/2',
            'deploying/prod/20991231T000000.000000Z/2/later']
        for marker in earlier + kept:
            self.tags.create(marker, self.sha)
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, self.command), 0)
        self.assertEqual({t for t in self.tags.read() if t.startswith('deploying/')}, set(kept))

    def test_a_legacy_launchers_own_record_also_releases_earlier_markers(self):
        earlier = 'deploying/prod/20261201T000000.000000Z/2/old'
        self.tags.create(earlier, self.sha)
        record = ['sh', '-c', 'git -C "$1" push --quiet origin "$2:refs/tags/deployed/prod/$(date -u +%Y%m%dT%H%M%SZ)/2"',
            'sh', str(self.repo), self.sha]
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, record, legacy=True), 0)
        self.assertFalse(any(t.startswith('deploying/') for t in self.tags.read()))

    def test_failing_to_release_earlier_markers_keeps_the_deploy_recorded(self):
        earlier = 'deploying/prod/20261201T000000.000000Z/2/old'
        self.tags.create(earlier, self.sha)
        with patch.object(self.tags, 'expire', side_effect=CleanupError('stale lease')):
            self.assertEqual(protect_run(self.tags, 'prod', '2', True, self.command), 0)
        refs = self.tags.read()
        self.assertTrue(any(t.startswith('deployed/prod/') for t in refs))
        self.assertEqual({t for t in refs if t.startswith('deploying/')}, {earlier})

    def test_a_pull_only_success_keeps_earlier_markers(self):
        earlier = 'deploying/test/20261201T000000.000000Z/2/old'
        self.tags.create(earlier, self.sha)
        self.assertEqual(protect_run(self.tags, 'test', '2', False, self.command), 0)
        self.assertEqual({t for t in self.tags.read() if t.startswith('deploying/')}, {earlier})

    def test_consumers_at_the_same_instant_keep_independent_protection(self):
        fixed = datetime(2026, 11, 23, tzinfo=timezone.utc)

        def run(command, env):
            if command == ['held-consumer']:
                held = {t for t in self.tags.read() if t.startswith('deploying/')}
                self.assertEqual(protect_run(self.tags, 'test', '2', False, ['true']), 0)
                self.assertEqual({t for t in self.tags.read() if t.startswith('deploying/')}, held)
                return 0
            return subprocess.run(command, env=env).returncode

        with patch('registry_maintenance.datetime') as clock, patch('registry_maintenance.child', side_effect=run):
            clock.now.return_value = fixed
            self.assertEqual(protect_run(self.tags, 'test', '2', False, ['held-consumer']), 0)

    def test_waits_for_the_remote_build_tag_before_acquiring_protection(self):
        def publish(_seconds):
            self.assertFalse(any(t.startswith('deploying/') for t in self.tags.read()))
            self.tags.create('build-999', self.sha)

        with patch('registry_maintenance.time.sleep', side_effect=publish):
            self.assertEqual(protect_run(self.tags, 'test', '999', False, self.command, wait=True), 0)
        self.assertTrue(self.ran.exists())

    def test_failed_child_leaves_its_marker(self):
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, ['sh', '-c', 'exit 7']), 7)
        self.assertTrue(any(t.startswith('deploying/') for t in self.tags.read()))

    def test_a_failed_deploy_keeps_earlier_markers(self):
        earlier = 'deploying/prod/20261201T000000.000000Z/2/old'
        self.tags.create(earlier, self.sha)
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, ['sh', '-c', 'exit 7']), 7)
        self.assertIn(earlier, self.tags.read())

    def test_legacy_timeout_stops_a_waiting_launcher_and_keeps_protection(self):
        start = datetime.now(timezone.utc)
        almost_due = start + timedelta(days=1, seconds=-1)
        with patch('registry_maintenance.datetime') as clock:
            clock.now.side_effect = [start, almost_due]
            status = protect_run(self.tags, 'prod', '2', True, ['sh', '-c', 'sleep 10; touch "$1"', 'sh',
                str(self.ran)], legacy=True)
        self.assertEqual(status, 124)
        self.assertFalse(self.ran.exists())
        self.assertTrue(any(t.startswith('deploying/') for t in self.tags.read()))

    def test_even_an_old_cleanup_marker_blocks_and_no_pull_starts(self):
        self.tags.create(MAINTENANCE, self.sha)
        with self.assertRaises(CleanupError):
            protect_run(self.tags, 'prod', '2', True, self.command)
        self.assertFalse(self.ran.exists())
        self.assertEqual(self.tags.read(), {'build-2': self.sha, MAINTENANCE: self.sha})

    def test_lost_reply_to_atomic_completion_checks_both_exact_refs(self):
        original = self.tags.git

        def git(*args):
            result = original(*args)
            if '--atomic' in args:
                raise CleanupError('lost push response')
            return result

        self.tags.git = git
        self.assertEqual(protect_run(self.tags, 'prod', '2', True, self.command), 0)
        refs = self.tags.read()
        self.assertEqual(len([name for name in refs if name.startswith('deployed/prod/')]), 1)
        self.assertFalse(any(name.startswith('deploying/') for name in refs))

    def test_existing_record_with_marker_still_present_does_not_confirm_failed_push(self):
        marker = 'deploying/prod/20261125T000000Z/2/abc'
        name = 'deployed/prod/20261125T000100Z/2'
        self.tags.create(marker, self.sha)
        self.tags.create(name, self.sha)
        original = self.tags.git
        def reject_push(*args):
            if '--atomic' in args:
                raise CleanupError('atomic push rejected')
            return original(*args)
        with patch.object(self.tags, 'git', side_effect=reject_push):
            with self.assertRaisesRegex(CleanupError, 'rejected'):
                self.tags.record_deployment(name, marker, self.sha)
        self.assertIn(marker, self.tags.read())

    def test_missing_remote_stops_before_the_child(self):
        self.git_command('remote', 'set-url', 'origin', str(self.root / 'missing'))
        with self.assertRaises(CleanupError):
            protect_run(self.tags, 'prod', '2', True, self.command)
        self.assertFalse(self.ran.exists())

    def test_cleanup_starting_during_the_deploys_read_cannot_also_proceed(self):
        read = self.tags.read
        reads = 0
        cleanup_running = []

        def read_with_cleanup():
            nonlocal reads
            snapshot = read()
            reads += 1
            if reads == 2:
                other = GitTags(self.repo)
                other.create(MAINTENANCE, self.sha)
                if any(t.startswith('deploying/') for t in other.read()):
                    other.remove(MAINTENANCE)
                else:
                    cleanup_running.append(True)
            return snapshot

        self.tags.read = read_with_cleanup
        self.assertEqual(protect_run(self.tags, 'prod', '2', False, self.command), 0)
        self.assertFalse(cleanup_running, 'cleanup and a pull must not both pass their handshake')

    def test_failed_cleanup_marker_read_stops_before_pulling(self):
        read = self.tags.read
        reads = 0

        def failing_read():
            nonlocal reads
            reads += 1
            if reads == 2:
                raise CleanupError('transient marker read failure')
            return read()

        self.tags.read = failing_read
        with self.assertRaises(CleanupError):
            protect_run(self.tags, 'test', '2', False, self.command)
        self.assertFalse(self.ran.exists())

    def test_lost_start_marker_reply_does_not_start_the_child(self):
        create = self.tags.create

        def failed_reply(name, commit):
            create(name, commit)
            raise CleanupError('lost start-marker reply')

        self.tags.create = failed_reply
        with self.assertRaises(CleanupError):
            protect_run(self.tags, 'test', '2', False, self.command)
        self.assertFalse(self.ran.exists())
        self.assertTrue(any(t.startswith('deploying/') for t in self.tags.read()))

    def test_reads_expected_images_from_the_builds_own_commit(self):
        (self.repo / 'modules/ops/script/build-and-push-images.sh').write_text('push completely-different\n')
        self.git_command('add', '.')
        self.git_command('commit', '--quiet', '-m', 'new push list')
        self.assertEqual(self.tags.repositories(self.sha), ['openforis/gui', 'openforis/gateway'])

    def test_annotated_build_tags_resolve_to_the_commit(self):
        self.git_command('tag', '-a', '-m', 'fixture', 'build-10')
        self.git_command('push', '--quiet', 'origin', 'refs/tags/build-10')
        self.assertEqual(self.tags.read()['build-10'], self.sha)

    def test_fourteen_day_boundary_accepts_both_timestamp_formats(self):
        now = datetime(2026, 11, 15, tzinfo=timezone.utc)
        self.assertEqual(marker_age('deploying/test/20261101T000000Z/2', now), timedelta(days=14))
        self.assertLess(marker_age('deploying/test/20261101T000000.000001Z/2/id', now), timedelta(days=14))
        self.assertIsNone(marker_age('deploying/test/unknown/2', now))
        self.assertIsNone(marker_age('deploying/test/2026111T000000Z/2', now))

    def test_expiry_requires_an_eligible_apply(self):
        marker = 'deploying/prod/20000101T000000Z/2'
        self.tags.create(marker, self.sha)
        host, registry = Mock(), Mock()
        host.gc_exists.return_value = False
        plan = CleanupPlan({'2'}, (), (), [])
        with patch('registry_maintenance.plan_cleanup', return_value=plan) as planner:
            for stamp in ('bad', datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')):
                blocker = f'deploying/test/{stamp}/2'
                self.tags.create(blocker, self.sha)
                cleanup(self.tags, registry, host, False)
                self.assertIn(marker, self.tags.read())
                self.tags.remove(blocker)
            planner.assert_not_called()
            cleanup(self.tags, registry, host, True)
            self.assertIn(marker, self.tags.read())
            plan.reasons.append('incomplete images')
            cleanup(self.tags, registry, host, False)
            self.assertIn(marker, self.tags.read())
            plan.reasons.clear()
            host.check_version.side_effect = CleanupError('unsupported registry')
            with self.assertRaisesRegex(CleanupError, 'unsupported'):
                cleanup(self.tags, registry, host, False)
            self.assertIn(marker, self.tags.read())
            host.collect.assert_not_called()
            host.check_version.side_effect = None
            cleanup(self.tags, registry, host, False)
            self.assertNotIn(marker, self.tags.read())
            host.collect.assert_called_once()

    def test_expiry_cannot_adopt_a_replacement_tag_object(self):
        marker = 'deploying/prod/20000101T000000Z/2'
        other = 'deploying/prod/20000101T000001Z/2/other'
        self.tags.create(marker, self.sha)
        self.tags.create(other, self.sha)
        expired = {marker: self.sha, other: self.sha}
        self.git_command('tag', '-a', '-m', 'replacement', marker, self.sha)
        self.git_command('push', '-f', 'origin', 'refs/tags/' + marker)
        with self.assertRaises(CleanupError):
            self.tags.expire(expired)
        refs = self.tags.read()
        self.assertEqual(refs[marker], self.git_command('rev-parse', 'refs/tags/' + marker).strip())
        self.assertEqual(refs[other], self.sha)

    def install_launcher(self):
        source = Path(__file__).resolve().parents[3]
        launcher = self.repo / 'bin/deploy'
        launcher.parent.mkdir()
        shutil.copy2(source / 'bin/deploy', launcher)
        for name in ('registry_cleanup.py', 'registry_maintenance.py'):
            shutil.copyfile(source / 'modules/ops/script' / name, self.repo / 'modules/ops/script' / name)
        return launcher

    def test_sigterm_to_launcher_pid_stops_before_worker_ami_dispatch(self):
        launcher = self.install_launcher()
        scripts = self.repo / 'hosting-services/aws/sepal'
        scripts.mkdir(parents=True)
        (scripts / 'build-worker-ami.sh').touch()
        self.git_command('add', '.')
        self.git_command('commit', '--quiet', '-m', 'current AMI launcher')
        self.git_command('push', '--force', 'origin', 'HEAD:refs/tags/build-2')
        config = self.root / 'config'
        config.mkdir()
        (config / 'env').write_text('DEPLOY_ENVIRONMENT=UAT\n')
        docker = self.root / 'docker'
        docker.write_text('#!/bin/sh\nset -eu\ncase "$1" in\n'
            'build) echo build-paused >&2; read -r release ;;\n'
            'run) touch "$DISPATCHED" ;;\nesac\n')
        docker.chmod(0o755)
        env = dict(os.environ, PATH=str(self.root) + ':' + os.environ['PATH'],
            TMPDIR=str(self.root), DISPATCHED=str(self.ran))
        env.pop('GIT_COMMIT', None)
        with subprocess.Popen([str(launcher), '-b', '2', '-c', str(config), '-o', 'build-worker-ami'],
                cwd=self.repo, env=env, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE, start_new_session=True) as process:
            try:
                self.assertTrue(select.select([process.stderr], [], [], 10)[0], 'Docker build did not start')
                self.assertEqual(process.stderr.readline(), b'build-paused\n')
                refs = self.tags.read()
                self.assertEqual(len([name for name in refs if name.startswith('deploying/test/')]), 1)
                process.terminate()  # Only the original bin/deploy PID receives SIGTERM.
                process.wait(timeout=10)
            finally:
                process.communicate(b'resume\n', timeout=10)
        self.assertFalse(self.ran.exists(), 'cancelled launcher dispatched the worker AMI')
        self.assertEqual(self.tags.read(), refs)
        self.assertEqual(process.returncode, 128 + signal.SIGTERM)

    def test_pinned_deploy_waits_before_guard_and_records_before_failed_publish(self):
        launcher = self.install_launcher()
        scripts = self.repo / 'hosting-services/aws/sepal'
        scripts.mkdir(parents=True)
        (scripts / 'deploy.sh').touch()
        (scripts / 'deploy.yml').write_text('- {image: fixture}\n')
        config = self.root / 'prod'
        config.mkdir()
        (config / 'env').write_text('DEPLOY_ENVIRONMENT=PROD\nDOCKER_REGISTRY_HOST=fixture\n')
        (self.root / 'aws-common').mkdir()
        (self.root / 'aws-common/env').touch()
        stubs = self.root / 'stubs'
        stubs.mkdir()
        def script(path, code):
            path.write_text('#!/bin/bash\nset -eu\n' + code)
            path.chmod(0o755)

        marker = "git -C \"$REPO\" ls-remote --refs origin 'refs/tags/deploying/*'"
        script(self.repo / 'bin/publish', f'''if [[ "$1" == --check ]]; then
    [[ -z "$({marker})" ]] && echo confirm >> "$TRACE"
    exit 1
fi
[[ -z "$({marker})" ]]
[[ "$#" == 4 && "$1" == --key && "$2" == "$TMPDIR/aws-common/sepal-publish" && "$3" == --yes && "$4" == 2 ]]
git -C "$REPO" ls-remote --exit-code origin 'refs/tags/deployed/prod/*/2' >/dev/null
echo publish >> "$TRACE"
exit "${{PUBLISH_STATUS:-1}}"
''')
        script(stubs / 'curl', f'''if [[ -n "$({marker})" ]]; then
    echo guarded >> "$TRACE"
    echo "${{GUARDED_HTTP:-200}}"
elif [[ -f "$READY" ]]; then
    echo ready >> "$TRACE"
    echo 200
else
    echo missing >> "$TRACE"
    echo 404
fi
''')
        script(stubs / 'sleep', f'[[ -z "$({marker})" ]] && touch "$READY"\n')
        script(stubs / 'docker', f'[[ -n "$({marker})" ]]\necho "$1" >> "$TRACE"\n')
        script(stubs / 'date', 'if [[ "$1" == +%s && -n "${LATE:-}" ]]; then echo 9999999999; else exec /bin/date "$@"; fi\n')
        self.git_command('add', '.')
        self.git_command('commit', '--quiet', '-m', 'current launcher')
        self.git_command('push', '--force', 'origin', 'HEAD:refs/tags/build-2')
        trace = self.root / 'trace'
        env = dict(os.environ, PATH=str(stubs) + ':' + os.environ['PATH'], TRACE=str(trace),
            REPO=str(self.repo), READY=str(self.root / 'ready'), TMPDIR=str(self.root))
        env.pop('GIT_COMMIT', None)
        def deploy(answer, *options, **extra_env):
            trace.write_text('')
            return subprocess.run([str(launcher), '-b', '2', '-c', str(config), '-o', 'deploy', *options],
                cwd=self.repo, env=dict(env, **extra_env), input=answer + '\n',
                text=True, capture_output=True, timeout=10)

        self.assertNotEqual(deploy('n').returncode, 0)
        self.assertEqual(trace.read_text().splitlines(), ['confirm'])
        self.assertFalse(any(t.startswith('deploying/') for t in self.tags.read()))
        result = deploy('y', '--wait')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('bin/publish --key', result.stdout, result.stderr)
        self.assertNotIn('Protection retained', result.stderr)
        self.assertEqual(trace.read_text().splitlines(), ['confirm', 'missing', 'ready', 'guarded', 'build', 'run', 'publish'])
        result = deploy('y', PUBLISH_STATUS='0')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(trace.read_text().splitlines(), ['confirm', 'guarded', 'build', 'run', 'publish'])
        result = deploy('y', LATE='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('too old to start', result.stderr)
        self.assertEqual(trace.read_text().splitlines(), ['confirm', 'guarded', 'build'])
        for name in self.tags.read():
            if name.startswith('deploying/'):
                self.tags.remove(name)
        result = deploy('y', '--wait', GUARDED_HTTP='404')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(trace.read_text().splitlines(), ['confirm', 'ready', 'guarded'])
        # An old outer guard invokes the new pinned script with only SEPAL_REGISTRY_GUARDED.
        result = deploy('y', SEPAL_REGISTRY_GUARDED='1')
        self.assertIn('bin/publish --key', result.stdout)
        self.assertEqual(trace.read_text().splitlines(), ['guarded', 'build', 'run'])

    def test_the_actual_deploy_launcher_guards_an_older_pinned_script(self):
        source = Path(__file__).resolve().parents[3]
        old = self.repo / 'bin/deploy'
        old.parent.mkdir()
        old.write_text('#!/bin/bash\ngit ls-remote --tags origin > "$GUARD_PROOF"\nprintf "%s\\n" "$@" > "$GUARD_ARGS"\n')
        old.chmod(0o755)
        self.git_command('add', '.')
        self.git_command('commit', '--quiet', '-m', 'older deploy')
        self.git_command('push', '--quiet', '--force', 'origin', 'HEAD:refs/tags/build-2')
        shutil.copyfile(source / 'bin/deploy', old)
        for name in ('registry_cleanup.py', 'registry_maintenance.py'):
            shutil.copyfile(source / 'modules/ops/script' / name, self.repo / 'modules/ops/script' / name)
        config = self.root / 'config'
        config.mkdir()
        (config / 'env').write_text('DEPLOY_ENVIRONMENT=UAT\n')
        tmp = self.root / 'tmp'
        tmp.mkdir()
        proof, args = self.root / 'proof', self.root / 'args'
        env = {k: v for k, v in os.environ.items() if k not in ('GIT_COMMIT', 'SEPAL_REGISTRY_GUARDED')}
        env.update(TMPDIR=str(tmp), GUARD_PROOF=str(proof), GUARD_ARGS=str(args))
        result = subprocess.run([str(old), '-b', '2', '-c', str(config), '-s', 'aws/sepal/deploy.sh'],
            env=env, cwd=self.repo, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('refs/tags/deploying/test/', proof.read_text())
        self.assertIn('--local', args.read_text())
        refs = self.tags.read()
        self.assertFalse(any(t.startswith('deploying/') for t in refs))
        self.assertTrue(any(t.startswith('deployed/test/') for t in refs))

    def test_actual_deploy_waits_without_protection_for_an_unpublished_build(self):
        launcher = self.install_launcher()
        config = self.root / 'config'
        config.mkdir()
        (config / 'env').write_text('DEPLOY_ENVIRONMENT=UAT\n')
        env = {k: v for k, v in os.environ.items() if k not in ('GIT_COMMIT', 'SEPAL_REGISTRY_GUARDED')}
        process = subprocess.Popen([str(launcher), '--wait', '-b', '999', '-c', str(config),
            '-s', 'aws/sepal/deploy.sh'], env=env, cwd=self.repo, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, start_new_session=True)
        try:
            output = b''
            while b'Waiting for build 999' not in output:
                self.assertTrue(select.select([process.stdout], [], [], 5)[0], 'no wait message')
                chunk = os.read(process.stdout.fileno(), 4096)
                self.assertTrue(chunk, output)
                output += chunk
            self.assertIsNone(process.poll())
            self.assertFalse(any(t.startswith('deploying/') for t in self.tags.read()))
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGTERM)
            process.communicate(timeout=10)

    def test_recovery_stops_gc_before_restarting_and_clears_the_marker_last(self):
        self.tags.create(MAINTENANCE, self.sha)
        host = HostFixture()
        recover(self.tags, host)
        self.assertTrue(host.healthy)
        self.assertFalse(host.gc)
        self.assertNotIn(MAINTENANCE, self.tags.read())

    def test_failed_health_check_keeps_the_marker(self):
        self.tags.create(MAINTENANCE, self.sha)
        host = HostFixture()
        host.fail_health = True
        with self.assertRaises(CleanupError):
            recover(self.tags, host)
        self.assertIn(MAINTENANCE, self.tags.read())

    def test_failed_cache_reset_removal_stops_recovery_and_keeps_the_marker(self):
        self.tags.create(MAINTENANCE, self.sha)
        host = HostFixture()
        host.fail_cache_reset = True
        with self.assertRaisesRegex(CleanupError, 'cache reset'):
            recover(self.tags, host)
        self.assertFalse(host.started)
        self.assertIn(MAINTENANCE, self.tags.read())


class HostFixture:
    def __init__(self):
        self.gc = True
        self.started = False
        self.healthy = False
        self.fail_health = False
        self.cache_reset = True
        self.fail_cache_reset = False

    def remove_cache_reset(self):
        if self.fail_cache_reset:
            raise CleanupError('cannot remove cache reset')
        self.cache_reset = False

    def gc_exists(self):
        return self.gc

    def remove_gc(self):
        self.gc = False

    def running(self):
        return self.started

    def start(self):
        assert not self.cache_reset, 'recovery must stop cache deletion before starting services'
        assert not self.gc, 'registry may not start while GC exists'
        self.started = True

    def wait_ready(self):
        assert self.started
        if self.fail_health:
            raise CleanupError('not healthy')
        self.healthy = True
