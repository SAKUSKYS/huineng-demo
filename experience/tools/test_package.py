"""Check Linux web-server readability even when building or testing on Windows."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

from experience.tools.package import patch, write_archive


class DeploymentArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.old, self.new, self.delta = [Path(temp.name) / (n + '.zip') for n in ('old', 'new', 'patch')]
        self.files = {'server.mjs': b'server', 'dist/index.html': b'home', 'dist/enterprise/index.html': b'old'}
        with ZipFile(self.old, 'x') as old:
            for name, data in self.files.items():
                old.writestr(name, data)

    def test_public_files_and_patch_layout(self):
        self.files.update({'dist/enterprise/index.html': b'new', 'dist/assets/common.js': b'script'})
        write_archive(self.new, self.files.items())
        patch(self.delta, self.old, self.new)
        with ZipFile(self.new) as full, ZipFile(self.delta) as delta:
            self.assertEqual(delta.namelist(), ['assets/common.js', 'enterprise/index.html'])
            for entry in full.infolist() + delta.infolist():
                self.assertEqual(entry.create_system, 3)
                self.assertEqual(entry.external_attr >> 16, 0o100644)
            for path in delta.namelist():
                self.assertEqual(delta.read(path), full.read('dist/' + path))

    def test_refuse_backend_changes(self):
        self.files['server.mjs'] = b'changed'
        write_archive(self.new, self.files.items())
        with self.assertRaisesRegex(ValueError, '服务端'):
            patch(self.delta, self.old, self.new)
        self.assertFalse(self.delta.exists())

    def test_reject_unexpected_paths(self):
        for path in ('dist/../root.js', 'dist/.env.js', '/x.js', 'dist/..\\root.js', 'dist/file.pem'):
            with self.subTest(path=path):
                with ZipFile(self.new, 'w') as new:
                    for name, data in self.files.items():
                        new.writestr(name, data)
                    new.writestr(path, b'forbidden')
                with self.assertRaisesRegex(ValueError, '非法静态文件'):
                    patch(self.delta, self.old, self.new)
                self.assertFalse(self.delta.exists())
