import json
import os
import stat
import subprocess
import sys
import unittest
from pathlib import Path
from runpy import run_path
from tempfile import TemporaryDirectory

SCRIPT = Path(__file__).resolve().parents[1] / "script" / "publish-google-adc"
WRITER = run_path(str(SCRIPT))


class DirectorySafetyTest(unittest.TestCase):
    def test_directory_and_destination_symlinks_are_refused(self):
        with TemporaryDirectory() as root:
            path = Path(root)
            (path / "outside").mkdir()
            (path / "config").symlink_to(path / "outside")
            (path / "credentials.json").symlink_to(path / "outside" / "credentials.json")
            with WRITER["directory"](root) as parent:
                with self.assertRaises(OSError):
                    with WRITER["directory"]("config", parent, create=True):
                        self.fail("followed the symlink")
                with self.assertRaises(ValueError):
                    WRITER["atomic_write"](parent, "credentials.json", b"x", 0o444)
            self.assertEqual(list((path / "outside").iterdir()), [])


@unittest.skipUnless(os.geteuid() == 0, "needs a disposable root environment for chroot and setuid")
class PublisherTest(unittest.TestCase):
    home_uid = 12401
    group = 9999

    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        root.chmod(0o755)
        self.homes = root / "homes"
        self.homes.mkdir()
        self.state = root / "state"
        self.state.mkdir()
        self.home = self.homes / "alice"
        self.home.mkdir()
        os.chown(self.home, self.home_uid, self.group)
        self.config = self.home / ".config"
        self.config.mkdir()
        self.config.chmod(0o1777)
        self.target = self.config / "sepal" / "google-credentials.json"

    def run_writer(self, revision, project, **overrides):
        request = {
            "id": 123, "username": "alice", "uid": self.home_uid, "gid": self.group, "revision": revision,
            "credentials": {"quota_project_id": project} if project else {},
        }
        request.update(overrides)
        return subprocess.run(
            [sys.executable, "-I", "-c",
             "import json,runpy,sys; runpy.run_path(sys.argv[1])['publish'](json.load(sys.stdin), *sys.argv[2:])",
             str(SCRIPT), str(self.homes), str(self.state)],
            input=json.dumps(request), text=True, capture_output=True, timeout=10,
        )

    def read(self):
        return json.loads(self.target.read_text())

    def test_replaces_atomically_as_owner_and_keeps_revision_outside_the_home(self):
        before = self.run_writer(3, "project-one")
        self.assertEqual(before.returncode, 0, before.stderr)
        self.assertEqual(self.target.stat().st_uid, self.home_uid)
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o444)
        with self.target.open() as old_file:
            cleared = self.run_writer(4, None)
            self.assertEqual(cleared.returncode, 0, cleared.stderr)
            self.assertEqual(json.load(old_file), {"quota_project_id": "project-one"})
        self.assertEqual(self.read(), {})
        self.target.unlink()
        self.target.write_text('{"revision":0}')
        self.assertNotEqual(self.run_writer(3, "stale").returncode, 0)
        self.assertEqual(self.read(), {"revision": 0})

    def test_refuses_a_mismatched_uid_and_symlinked_destination(self):
        self.assertNotEqual(self.run_writer(1, "example", uid=23501).returncode, 0)
        outside = self.state / "outside"
        outside.mkdir()
        (self.config / "sepal").symlink_to(outside)

        self.assertNotEqual(self.run_writer(1, "example").returncode, 0)
        self.assertEqual(list(outside.iterdir()), [])

    def test_another_account_cannot_write_into_the_adc_directory(self):
        self.home.chmod(0o770)
        result = self.run_writer(1, "example-project")
        self.assertEqual(result.returncode, 0, result.stderr)
        other = subprocess.run(
            [sys.executable, "-I", "-c", "import pathlib,sys; pathlib.Path(sys.argv[1]).unlink()", str(self.target)],
            user=23501, group=self.group, extra_groups=[], text=True, capture_output=True, timeout=10,
        )
        self.assertNotEqual(other.returncode, 0)
        self.assertEqual(self.read(), {"quota_project_id": "example-project"})
