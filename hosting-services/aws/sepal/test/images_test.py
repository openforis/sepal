import os
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)) + '/..')

import images  # noqa: E402

VERSION = '1938'
HOST = 'registry.test'


class EnvNameTest(unittest.TestCase):

    def test_names_the_variable_after_the_module(self):
        self.assertEqual(images.env_name('task-manager'), 'TASK_MANAGER_IMAGE')
        self.assertEqual(images.env_name('task'), 'TASK_IMAGE')


class EnvLinesTest(unittest.TestCase):

    def test_pins_each_image_to_the_digest_of_its_build_tag(self):
        asked = []

        def fetch_digest(name, reference):
            asked.append((name, reference))
            return {('gateway', VERSION): 'sha256:g', ('gui', VERSION): 'sha256:u'}[(name, reference)]

        lines = images.env_lines(VERSION, ['gui', 'gateway'], fetch_digest=fetch_digest, registry_host=HOST)

        self.assertEqual(lines, [
            'GUI_IMAGE=registry.test/openforis/gui@sha256:u',
            'GATEWAY_IMAGE=registry.test/openforis/gateway@sha256:g',
        ])
        self.assertEqual(asked, [('gui', VERSION), ('gateway', VERSION)])


class MainTest(unittest.TestCase):

    def test_a_missing_image_names_it(self):
        message = f'{HOST}/openforis/task:{VERSION} is not in the registry'

        def fetch_digest(name, reference):
            raise images.ImagesError(message)

        with self.assertRaises(SystemExit) as raised:
            images.main(['images.py', 'env', VERSION, 'task'], {'DOCKER_REGISTRY_HOST': HOST},
                        fetch_digest=fetch_digest)

        self.assertEqual(raised.exception.code, f'Error: {message}')


if __name__ == '__main__':
    unittest.main()
