import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import package_windows as package
import verify_windows as verify


class PackagingTests(unittest.TestCase):
    def test_private_files_never_enter_an_archive(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        with patch.object(package, "ROOT", root):
            for name in [".env", ".local/admin.txt", ".local/data/PG_VERSION",
                         ".local/runtime/python/notes.dump", ".local/reason/runtime/session.log",
                         ".local/minilm/.env.production", ".local/backups/secret"]:
                with self.subTest(name=name):
                    path = root / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.touch()
                    with self.assertRaises(ValueError):
                        package.check_entry(path, name)
            safe = root / "web/index.html"
            safe.parent.mkdir()
            safe.touch()
            package.check_entry(safe, "web/index.html")

    def test_integrity_and_sensitive_path_checks_precede_extraction(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        archive = root / "bad.zip"
        dest = root / "stage"
        with ZipFile(archive, "w") as z:
            z.writestr("api.py", "")
            z.writestr(".local/data/PG_VERSION", "17")
        with self.assertRaisesRegex(ValueError, "checksum"):
            verify.unpack(archive, "0" * 64, dest)
        with self.assertRaisesRegex(ValueError, "Unexpected release content"):
            verify.unpack(archive, hashlib.sha256(archive.read_bytes()).hexdigest(), dest)
        self.assertFalse(dest.exists())
