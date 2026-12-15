import importlib.util
import pathlib
import tempfile
import unittest
import copy

spec = importlib.util.spec_from_file_location("license_verifier", pathlib.Path(__file__).with_name("verify-license-inventory.py"))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

class LicenseInventoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = pathlib.Path(temp.name)
        self.source = "a" * 40
        self.m = {"source": self.source, "run": 123, "components": []}
        for name in sorted(v.REQUIRED):
            row = {"name": name, "version": "synthetic-1", "license": "fixture only", "upstream": "https://example.invalid"}
            row["binaries"] = [self.file(name + ".bin")]
            row["notices"] = [self.file(name + ".txt")]
            if name == "7-Zip":
                row["corresponding_source"] = [self.file("source.tar")]
            self.m["components"].append(row)
        self.m["third_party_notices"] = self.file("THIRD_PARTY_NOTICES.txt")

    def file(self, name):
        p = self.root / name
        p.write_text("synthetic fixture " + name)
        return {"path": name, "sha256": v.digest(p)}

    def verify(self):
        return v.verify(self.root, self.m, self.source, 123)

    def test_positive(self):
        self.assertEqual(self.verify()["status"], "STRUCTURAL_PASS")

    def test_missing_component(self):
        self.m["components"].pop()
        with self.assertRaises(ValueError): self.verify()

    def test_missing_source(self):
        next(r for r in self.m["components"] if r["name"] == "7-Zip").pop("corresponding_source")
        with self.assertRaises(ValueError): self.verify()

    def test_tampered(self):
        (self.root / "7-Zip.bin").write_text("changed")
        with self.assertRaises(ValueError): self.verify()

    def test_unaccounted(self):
        self.file("extra.dll")
        with self.assertRaises(ValueError): self.verify()

    def test_wrong_run(self):
        self.m["run"] = 456
        with self.assertRaises(ValueError): self.verify()

    def test_duplicate(self):
        self.m["components"].append(copy.deepcopy(self.m["components"][0]))
        with self.assertRaises(ValueError): self.verify()

    def test_unsafe_path(self):
        self.m["third_party_notices"]["path"] = "../outside"
        with self.assertRaises(ValueError): self.verify()

    def test_unknown_version(self):
        self.m["components"][0]["version"] = "UNKNOWN"
        with self.assertRaises(ValueError): self.verify()

    def test_missing_notice(self):
        self.m["components"][0]["notices"] = []
        with self.assertRaises(ValueError): self.verify()

    def test_windows_paths(self):
        for name in ("CON.txt", "foo/NUL", "COM1.bin", "LPT²", "name.", "name ", "a:stream", "a\\b", "a//b", "a/./b", "a?b"):
            with self.subTest(name=name):
                self.assertFalse(v.safe_name(name))

    def test_case_collision(self):
        self.m["components"][0]["notices"].append(self.file("7-ZIP.txt"))
        with self.assertRaisesRegex(ValueError, "case-insensitive"): self.verify()

    def test_link(self):
        target = self.root / "7-Zip.bin"
        target.rename(self.root / "target.bin")
        target.symlink_to(self.root / "target.bin")
        with self.assertRaises(ValueError): self.verify()

    def test_reparse_attribute(self):
        from unittest.mock import Mock
        path = Mock()
        path.lstat.return_value.st_file_attributes = 0x400
        path.is_symlink.return_value = False
        self.assertTrue(v.linked(path))

if __name__ == "__main__":
    unittest.main()
