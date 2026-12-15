"""Native Windows junction regression; no Office or NAS acceptance."""
import importlib.util
import pathlib
import subprocess
import tempfile
import unittest
import os

spec = importlib.util.spec_from_file_location("v", pathlib.Path(__file__).with_name("verify-license-inventory.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

@unittest.skipUnless(os.name == "nt", "native Windows required")
class WindowsTests(unittest.TestCase):
    def test_real_junction(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp).resolve()
            target = root / "target"
            target.mkdir()
            junction = root / "junction"
            subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", str(junction), str(target)], check=True, capture_output=True)
            try:
                self.assertTrue(v.linked(junction))
                self.assertTrue(junction.is_dir())
                self.assertFalse(junction.is_symlink())
                with self.assertRaisesRegex(ValueError, "linked root"):
                    v.verify(junction, {}, "a"*40, 1)
            finally:
                os.rmdir(junction)

if __name__ == "__main__":
    unittest.main()
