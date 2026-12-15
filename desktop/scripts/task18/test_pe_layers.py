import importlib.util
import pathlib
import json
import struct
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('layers',pathlib.Path(__file__).with_name('verify-pe-layers.py'))
v=importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

def header(p,arch):
    h=bytearray(90)
    h[:2]=b'MZ'
    struct.pack_into('<I',h,60,64)
    h[64:68]=b'PE\0\0'
    machine,magic=(0x8664,0x20b) if arch=='x64' else (0x14c,0x10b)
    struct.pack_into('<H',h,68,machine)
    struct.pack_into('<H',h,88,magic)
    p.write_bytes(h)

class Layers(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=pathlib.Path(tmp.name)
        self.outer=self.root/'Setup.exe'
        header(self.outer,'x86')
        self.inner='x64'
        self.nested=True
        self.missing=False
        self.bad=False
        self.archive='app-64.7z'
    def extract(self,archive,dest,tool):
        dest.mkdir()
        if self.nested and archive==self.outer:
            (dest/self.archive).write_bytes(b'synthetic archive transport')
            return
        if self.missing:return
        app=dest/'KTC Task18 Acceptance.exe'
        header(app,self.inner)
        if self.bad:app.write_bytes(b'MZ')
        (dest/'resources').mkdir()
        directory=dest/'resources'/'app'
        (directory/'electron').mkdir(parents=True)
        (directory/'electron'/'launcher.cjs').write_text('synthetic entry')
        (directory/'package.json').write_text(json.dumps(dict(name='ktc-production-control-desktop',main='electron/launcher.cjs',version='1.9.26',ktcTask18Schema=1,ktcAcceptanceProfile=True,ktcTask18Package=True,ktcDeploymentEnvironment='acceptance')))
    def verify(self):
        with patch.object(v,'extract',side_effect=self.extract):
            return v.verify_layers(self.outer,v.sha(self.outer),'mock transport',dict(asar=False,version='1.9.26',schema=1))
    def test_setup_x86_wrapper_x64_payload(self):
        result=self.verify()
        self.assertEqual((result['outer_arch'],result['inner_arch']),('x86','x64'))
    def test_portable_direct_payload(self):
        self.nested=False
        self.assertEqual(self.verify()['inner_arch'],'x64')
    def test_x86_inner_rejected(self):
        self.inner='x86'
        with self.assertRaisesRegex(ValueError,'inner Electron must be x64'):self.verify()
    def test_missing_payload(self):
        self.missing=True
        with self.assertRaisesRegex(ValueError,'missing or ambiguous'):self.verify()
    def test_corrupt_inner(self):
        self.bad=True
        with self.assertRaisesRegex(ValueError,'invalid DOS'):self.verify()
    def test_wrong_archive(self):
        self.archive='app-32.7z'
        with self.assertRaisesRegex(ValueError,'non-x64'):self.verify()
    def test_outer_hash(self):
        with self.assertRaisesRegex(ValueError,'outer hash mismatch'):v.verify_layers(self.outer,'0'*64,'unused',dict(asar=False,version='1.9.26',schema=1))
    def test_inconsistent_header(self):
        h=bytearray(self.outer.read_bytes())
        struct.pack_into('<H',h,88,0x20b)
        self.outer.write_bytes(h)
        with self.assertRaisesRegex(ValueError,'unsupported PE'):self.verify()
if __name__=='__main__':unittest.main()
