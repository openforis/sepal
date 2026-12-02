import os
import re
import unittest

SEPAL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

# The apps and storage hosts look up the main host's address themselves, since they are prepared alongside it


class PreparePlaybooksTest(unittest.TestCase):

    def test_the_syslog_address_is_set_before_any_task_uses_it(self):
        for playbook in ['deploy-prepare-sepal-apps.yml', 'deploy-prepare-sepal-storage.yml']:
            with self.subTest(playbook=playbook):
                lines = read(playbook).splitlines()

                defined = [number for number, line in enumerate(lines) if re.match(r'\s*syslog_address:', line)]
                used = [number for number, line in enumerate(lines) if uses_syslog_address(line)]

                self.assertEqual(len(defined), 1, playbook)
                self.assertTrue(used, playbook)
                self.assertLess(defined[0], min(used), f'{playbook} line {min(used) + 1}: {lines[min(used)].strip()}')


def uses_syslog_address(line):
    if re.search(r'\{\{\s*syslog_address\b', line):
        return True
    template = re.search(r'\bsrc[=:]\s*"?([\w./-]+)', line)
    return bool(template) and os.path.isfile(os.path.join(SEPAL_DIR, template.group(1))) \
        and 'syslog_address' in read(template.group(1))


def read(path):
    with open(os.path.join(SEPAL_DIR, path)) as file:
        return file.read()


if __name__ == '__main__':
    unittest.main()
