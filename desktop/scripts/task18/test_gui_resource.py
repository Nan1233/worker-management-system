import hashlib
import importlib.util
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
import zipfile

spec=importlib.util.spec_from_file_location("sbom",pathlib.Path(__file__).with_name("package-sbom.py"))
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
CSC=pathlib.Path(os.environ["WINDIR"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"

class ResourceTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.root=pathlib.Path(t.name).resolve()
        self.bundle=self.root/"bundle";self.bundle.mkdir()
        self.zip=self.root/"original.zip"
        self.marker=self.root/"executed.txt"
        self.source=self.root/"fixture.cs"
        self.source.write_text('class Fixture { static void Main() { System.IO.File.WriteAllText('+json.dumps(str(self.marker))+', "executed"); } }',encoding="utf-8")
        self.files={"main.txt":b"hello","data.json":b'{"fixture":true}',"nested/data.bin":bytes(range(16)),"nested/ti\u1ebfng Vi\u1ec7t.txt":b"unicode","runtime/node.exe":b"synthetic node","runtime/Lib/fixture.py":b"pass"}
        self.oracle={k:(len(v),hashlib.sha256(v).hexdigest()) for k,v in self.files.items()}
        self.write_zip(self.zip,self.files.items())
        self.exe=self.bundle/"KTC-Task18-Acceptance.exe"
    def tearDown(self):
        self.assertFalse(self.marker.exists(),"fixture entrypoint executed")
    def write_zip(self,path,rows):
        with zipfile.ZipFile(path,"w") as z:
            for name,data in rows:z.writestr(name,data)
    def compile(self,resource="payload.zip",archive=None,real=False):
        source=pathlib.Path(__file__).with_name("AcceptanceGui.cs") if real else self.source
        args=[str(CSC),"/nologo","/target:exe","/codepage:65001","/out:"+str(self.exe)]
        if real:args+=["/r:System.Windows.Forms.dll","/r:System.Drawing.dll","/r:System.IO.Compression.dll","/r:System.IO.Compression.FileSystem.dll"]
        if resource is not None:args+=["/resource:"+str(archive or self.zip)+","+resource]
        subprocess.run(args+[str(source)],check=True,capture_output=True,text=True,timeout=60)
    def read(self,original=None,limit=512*1024**2,expected=None):
        out=self.root/"embedded.zip"
        audit=s.gui_resource(self.exe,out,self.root,expected or s.pe.sha(self.exe),original,limit)
        return out,audit
    def check_inventory(self,manifest):
        layers=[x for x in manifest["layers"] if "resource" in x]
        self.assertEqual(len(layers),1)
        layer=layers[0]
        self.assertEqual({r["path"]:(r["size"],r["sha256"]) for r in layer["files"]},self.oracle)
        self.assertEqual(layer["resource"]["exe_sha256"],s.pe.sha(self.exe))
        self.assertEqual(layer["resource"]["embedded_sha256"],s.pe.sha(self.zip))
        self.assertEqual(sum(len(l["files"]) for l in manifest["layers"]),len(self.oracle)+1)
        return layer
    def test_real_fixture_oracle(self):
        self.compile()
        output,audit=self.read(self.zip)
        self.assertEqual(output.read_bytes(),self.zip.read_bytes())
        dest=self.root/"extracted";s.unzip(output,dest)
        self.assertEqual({r["path"]:(r["size"],r["sha256"]) for r in s.scan(dest)},self.oracle)
        self.assertFalse(self.marker.exists())
        print("GUI_ORACLE "+json.dumps(dict(**audit,original_sha256=s.pe.sha(self.zip),files=len(self.oracle),mismatch=0,duplicates=0,entrypoint_executed=False)))
    def test_missing_resource(self):
        self.compile(None)
        with self.assertRaisesRegex(ValueError,"resource reader failed"):self.read()
    def test_wrong_name(self):
        self.compile("other.zip")
        with self.assertRaisesRegex(ValueError,"resource reader failed"):self.read()
    def test_changed_resource(self):
        self.compile()
        other=self.root/"changed.zip";self.write_zip(other,[("changed",b"x")])
        self.compile(archive=other)
        with self.assertRaisesRegex(ValueError,"pre-embed ZIP mismatch"):self.read(self.zip)
    def test_original_mismatch(self):
        self.compile()
        self.write_zip(self.zip,[("different",b"y")])
        with self.assertRaisesRegex(ValueError,"pre-embed ZIP mismatch"):self.read(self.zip)
    def test_wrong_exe_hash(self):
        self.compile()
        with self.assertRaisesRegex(ValueError,"checksum mismatch"):self.read(expected="0"*64)
    def test_invalid_exe(self):
        self.exe.write_bytes(b"not managed")
        with self.assertRaises(ValueError):self.read()
    def test_invalid_zip(self):
        self.zip.write_bytes(b"not zip")
        self.compile()
        with self.assertRaises(zipfile.BadZipFile):s.build(self.bundle,"a"*40,1,None)
    def test_traversal(self):
        self.write_zip(self.zip,[("../escape",b"x")])
        self.compile()
        with self.assertRaisesRegex(ValueError,"unsafe ZIP"):s.build(self.bundle,"a"*40,1,None)
    def test_case_collision(self):
        self.write_zip(self.zip,[("A.txt",b"x"),("a.txt",b"y")])
        self.compile()
        with self.assertRaisesRegex(ValueError,"unsafe ZIP"):s.build(self.bundle,"a"*40,1,None)
    def test_duplicate(self):
        self.write_zip(self.zip,[("same",b"x"),("same",b"y")])
        self.compile()
        with self.assertRaisesRegex(ValueError,"unsafe ZIP"):s.build(self.bundle,"a"*40,1,None)
    def test_resource_limit(self):
        self.compile()
        with self.assertRaisesRegex(ValueError,"resource reader failed"):self.read(limit=1)
    def test_extraction_limit(self):
        self.compile()
        output,_=self.read()
        with self.assertRaisesRegex(ValueError,"ZIP limits"):s.unzip(output,self.root/"out",max_bytes=1)
    def test_root_integration(self):
        self.compile()
        self.check_inventory(s.build(self.bundle,"a"*40,1,None,self.zip))
    def test_nested_integration(self):
        folder=self.bundle/"nested";folder.mkdir()
        self.exe=folder/self.exe.name
        self.compile()
        self.check_inventory(s.build(self.bundle,"a"*40,1,None,self.zip))
    def test_preembed_without_gui(self):
        with self.assertRaisesRegex(ValueError,"exactly one GUI"):s.build(self.bundle,"a"*40,1,None,self.zip)
    def test_actual_gui_source(self):
        self.compile(real=True)
        layer=self.check_inventory(s.build(self.bundle,"a"*40,1,None,self.zip))
        print("GUI_SOURCE_ORACLE "+json.dumps(layer["resource"]))

if __name__=="__main__":unittest.main()
