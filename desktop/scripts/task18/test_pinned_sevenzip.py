import importlib.util
import pathlib
import tempfile
import unittest
import hashlib
import struct
from unittest.mock import patch
import json

spec=importlib.util.spec_from_file_location("p",pathlib.Path(__file__).with_name("pinned-sevenzip.py"))
p=importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class PinTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root=pathlib.Path(t.name)
        self.lock=json.loads(p.LOCK.read_text())
        self.output="7-Zip 26.06 (x64) : copyright\n 0 : 26.06 : C:/official/7z.dll\n"
        for name in ("7z.exe","7z.dll"):
            data=bytearray(128)
            data[:2]=b"MZ"
            struct.pack_into("<I",data,60,64)
            data[64:68]=b"PE\0\0"
            struct.pack_into("<H",data,68,0x8664)
            struct.pack_into("<H",data,88,0x20b)
            self.file(name,data)
        self.file("License.txt",b"fixture license")
        self.lock["files"]={name:self.hash(self.root/name) for name in self.lock["files"]}
        self.mock=patch.object(p,"command",return_value=self.output)
        self.cmd=self.mock.start()
        self.addCleanup(self.mock.stop)

    def file(self,n,b):
        path=self.root/n
        path.write_bytes(b)
        return path

    def hash(self,path):
        return hashlib.sha256(path.read_bytes()).hexdigest()

    def test_correct(self):
        p.verify_runtime(self.root,self.lock)
        p.source_version('#define MY_VERSION_NUMBERS "26.06"',"26.06")

    def test_wrong_version(self):
        self.cmd.return_value=self.output.replace("26.06","26.05")
        with self.assertRaisesRegex(ValueError,"version"): p.verify_runtime(self.root,self.lock)

    def test_wrong_architecture(self):
        data=bytearray((self.root/"7z.exe").read_bytes())
        struct.pack_into("<H",data,68,0x14c)
        f=self.file("7z.exe",data)
        self.lock["files"]["7z.exe"]=self.hash(f)
        with self.assertRaisesRegex(ValueError,"architecture"): p.verify_runtime(self.root,self.lock)

    def test_binary_checksum(self):
        self.file("7z.exe",b"bad")
        with self.assertRaisesRegex(ValueError,"checksum"): p.verify_runtime(self.root,self.lock)

    def test_dll_checksum(self):
        self.file("7z.dll",b"bad")
        with self.assertRaisesRegex(ValueError,"checksum"): p.verify_runtime(self.root,self.lock)

    def test_source_checksum(self):
        f=self.file("source.7z",b"changed")
        with self.assertRaisesRegex(ValueError,"checksum"): p.check(f,self.lock["source"]["sha256"])

    def test_source_version(self):
        with self.assertRaisesRegex(ValueError,"source version"): p.source_version('#define MY_VERSION_NUMBERS "26.05"',"26.06")

    def test_missing_source(self):
        with self.assertRaisesRegex(ValueError,"missing"): p.check(self.root/"source.7z",self.lock["source"]["sha256"])

    def test_license(self):
        self.file("License.txt",b"changed")
        with self.assertRaisesRegex(ValueError,"checksum"): p.verify_runtime(self.root,self.lock)
        (self.root/"License.txt").unlink()
        with self.assertRaisesRegex(ValueError,"missing"): p.verify_runtime(self.root,self.lock)

    def test_packaging_gate(self):
        workflow=pathlib.Path(__file__).resolve().parents[3]/".github/workflows/task18-dedicated-delivery.yml"
        s=workflow.read_text()
        self.assertLess(s.index("pinned-sevenzip.py prepare"),s.index("npm ci"))
        self.assertLess(s.index("pinned-sevenzip.py stage"),s.index("Get-ChildItem $bundle -Recurse -File"))
        self.assertLess(s.index("pinned-sevenzip.py stage"),s.index("actions/upload-artifact"))
        self.assertLess(s.index("pinned-sevenzip.py stage"),s.index("publish-acceptance.py --private-bundle"))
        self.assertIn("ktc-sevenzip/official",s)

if __name__=="__main__":
    unittest.main()
