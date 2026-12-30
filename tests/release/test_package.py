"""Adversarial packaging fixtures, all under a disposable root (Python 3.9+)."""
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from tools import distribute


class PackageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='xgame-audit-')
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.listing = self.root/'list.txt'
        self.listing.write_text('app.ts\nlist.txt\n', encoding='utf-8')
        self.script = self.root/'app.ts'
        self.script.write_bytes(b'const sample = 1\n')
        config = patch.multiple(distribute, ROOT=self.root, LIST=self.listing)
        config.start()
        self.addCleanup(config.stop)

    def test_build_ignores_unlisted_content_and_normalizes_line_endings(self):
        def package():
            return distribute.archive(distribute.sources(distribute.manifest()))
        first = package()
        for name in ['data/private.txt', 'saves/mock.sav', 'CD-DA/07.ogg', 'trace.csv']:
            path = self.root/name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(b'synthetic placeholder')
        self.script.write_bytes(b'const sample = 1\r\n')
        self.assertEqual(first,package())
        with zipfile.ZipFile(io.BytesIO(first)) as z:
            self.assertEqual(z.namelist(), ['XGame-Web-GitHub/app.ts','XGame-Web-GitHub/list.txt'])
            self.assertEqual(z.read('XGame-Web-GitHub/app.ts'),b'const sample = 1\n')

    def test_forbid_traversal_private_inputs_and_duplicate_members(self):
        for entry in ['script.js','run.cjs','launch.bat','launch.command','../leak.txt','/leak.txt','data/hidden.txt','saves/save.sav',
                      'CD-DA/track.mp3','file.exe','sub\\path.txt','x.txt\nx.txt']:
            self.listing.write_text(entry+'\n',encoding='utf-8')
            with self.subTest(entry=entry), self.assertRaises(ValueError):
                distribute.manifest()

    def test_forbid_null_bytes_credentials_and_personal_paths(self):
        for payload in [b'example\0',b'ghp_'+b'x'*36,b'/'+b'home/'+b'example/private']:
            self.script.write_bytes(payload)
            with self.assertRaises(ValueError):
                distribute.sources(distribute.manifest())

    def test_forbid_links_inside_an_approved_path(self):
        link = self.root/'alias.txt'
        try:
            link.symlink_to(self.script)
        except (NotImplementedError,OSError):
            self.skipTest('No permission to create symbolic links')
        with self.assertRaises(ValueError):
            distribute.sources(['alias.txt'])

    def test_force_added_file_fails_index_audit(self):
        def git(*args):
            subprocess.run(['git',*args], cwd=self.root, check=True)
        git('init','-q')
        git('add','-f','app.ts','list.txt')
        distribute.audit_index(distribute.manifest())
        (self.root/'extra.sav').write_bytes(b'dummy')
        git('add','-f','extra.sav')
        with self.assertRaises(ValueError):
            distribute.audit_index(distribute.manifest())
