import hashlib
import importlib.util
import json
import os
import pathlib
import shutil
import struct
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("sbom",pathlib.Path(__file__).with_name("package-sbom.py"))
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
fixture=pathlib.Path(os.environ["TASK18_ASAR_FIXTURE"])

class AsarTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root=pathlib.Path(t.name).resolve()
        self.archive=self.root/"app.asar"
        shutil.copyfile(fixture/"app.asar",self.archive)
        shutil.copytree(fixture/"app.asar.unpacked",self.root/"app.asar.unpacked")
        self.oracle=json.loads((fixture/"oracle.json").read_text(encoding="utf-8"))
    def inspect(self,files=1000,limit=1024**2):
        return s.asar.inspect(self.archive,self.root/"out",s.safe,files,limit)
    def mutate(self,fn):
        b=self.archive.read_bytes()
        _,h=struct.unpack_from("<II",b)
        _,n=struct.unpack_from("<II",b,8)
        tree=json.loads(b[16:16+n])
        fn(tree)
        j=json.dumps(tree,separators=(",",":"),ensure_ascii=False).encode()
        body=struct.pack("<I",len(j))+j
        body+=b"\0"*((-len(body))%4)
        header=struct.pack("<I",len(body))+body
        self.archive.write_bytes(struct.pack("<II",4,len(header))+header+b[8+h:])
    def rows(self,root):
        return {x["path"]:(x["size"],x["sha256"]) for x in s.scan(root)}
    def expected(self,unpacked):
        return {x["path"]:(x["size"],x["sha256"]) for x in self.oracle if x["unpacked"]==unpacked}
    def test_real_oracle(self):
        refs=self.inspect()
        self.assertEqual(set(refs),set(self.expected(True)))
        self.assertEqual(self.rows(self.root/"out"),self.expected(False))
        self.assertEqual(self.rows(self.root/"app.asar.unpacked"),self.expected(True))
        print("ASAR_ORACLE packed=%d unpacked=%d mismatch=0"%(len(self.expected(False)),len(self.expected(True))))
    def test_packed_tamper(self):
        b=bytearray(self.archive.read_bytes());b[-1]^=1;self.archive.write_bytes(b)
        with self.assertRaisesRegex(ValueError,"integrity"):self.inspect()
    def test_unpacked_tamper(self):
        p=self.root/"app.asar.unpacked/native.node";p.write_bytes(b"bad!")
        with self.assertRaisesRegex(ValueError,"integrity"):self.inspect()
    def test_missing(self):
        (self.root/"app.asar.unpacked/native.node").unlink()
        with self.assertRaises(ValueError):self.inspect()
    def test_extra(self):
        (self.root/"app.asar.unpacked/extra").write_bytes(b"x")
        with self.assertRaisesRegex(ValueError,"inventory mismatch"):self.inspect()
    def test_unsafe(self):
        self.mutate(lambda t:t["files"].update({"../escape":t["files"]["main.js"]}))
        with self.assertRaises(ValueError):self.inspect()
    def test_case_collision(self):
        self.mutate(lambda t:t["files"].update({"MAIN.JS":t["files"]["main.js"]}))
        with self.assertRaises(ValueError):self.inspect()
    def test_duplicate_json(self):
        with self.assertRaisesRegex(ValueError,"duplicate"):json.loads('{"a":1,"a":2}',object_pairs_hook=s.asar.unique)
    def test_invalid_offset(self):
        self.mutate(lambda t:t["files"]["main.js"].update(offset="-1"))
        with self.assertRaisesRegex(ValueError,"offset"):self.inspect()
    def test_overlap(self):
        def change(t):
            a=t["files"]["main.js"];a.pop("integrity",None)
            b=t["files"]["data.json"];b.pop("integrity",None);b["offset"]=a["offset"]
        self.mutate(change)
        with self.assertRaisesRegex(ValueError,"overlapping"):self.inspect()
    def test_truncated(self):
        self.archive.write_bytes(self.archive.read_bytes()[:-1])
        with self.assertRaises(ValueError):self.inspect()
    def test_limits(self):
        with self.assertRaises(ValueError):self.inspect(limit=1)
    def test_count_limit(self):
        with self.assertRaises(ValueError):self.inspect(files=1)
    def test_symlink(self):
        p=self.root/"app.asar.unpacked/native.node";target=self.root/"target";p.rename(target);p.symlink_to(target)
        with self.assertRaises(ValueError):self.inspect()
    def test_no_integrity_independent_oracle(self):
        def strip(t):
            for x in t["files"].values():
                if "files" in x:strip(x)
                else:x.pop("integrity",None)
        self.mutate(strip)
        p=self.root/"app.asar.unpacked/native.node";p.write_bytes(b"bad!")
        self.inspect()
        self.assertNotEqual(self.rows(self.root/"app.asar.unpacked"),self.expected(True))
    def integration(self,nested):
        if nested:
            folder=self.root/"resources";folder.mkdir()
            self.archive.rename(folder/"app.asar")
            (self.root/"app.asar.unpacked").rename(folder/"app.asar.unpacked")
        m=s.build(self.root,"a"*40,123,None)
        layer=next(x for x in m["layers"] if "unpacked_references" in x)
        self.assertEqual({x["path"]:(x["size"],x["sha256"]) for x in layer["files"]},self.expected(False))
        self.assertEqual(layer["unpacked_references"],["native.node"])
        self.assertEqual(sum(x["path"].endswith("native.node") for l in m["layers"] for x in l["files"]),1)
        self.assertEqual({(x["name"],x["version"]) for x in layer["components"] if x["kind"]=="npm-runtime"},{("@scope/pkg","1.0.0"),("child","2.0.0")})
    def test_root_integration(self):self.integration(False)
    def test_nested_integration(self):self.integration(True)

if __name__=="__main__":unittest.main()
