import importlib.util,json,pathlib,struct,tempfile,unittest
spec=importlib.util.spec_from_file_location('layers',pathlib.Path(__file__).with_name('verify-pe-layers.py'))
v=importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
class Identity(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.root=pathlib.Path(t.name)
        self.pkg=dict(name='ktc-production-control-desktop',main='electron/launcher.cjs',version='1.9.26',ktcTask18Schema=1,ktcAcceptanceProfile=True,ktcTask18Package=True,ktcDeploymentEnvironment='acceptance')
        self.expected=dict(asar=False,version='1.9.26',schema=1)
    def unpacked(self):
        p=self.root/'app';(p/'electron').mkdir(parents=True)
        (p/'electron'/'launcher.cjs').write_bytes(b'entry')
        (p/'package.json').write_text(json.dumps(self.pkg))
    def packed(self):
        data=json.dumps(self.pkg).encode();entry=b'entry'
        tree=dict(files={'package.json':dict(offset='0',size=len(data)),'electron':dict(files={'launcher.cjs':dict(offset=str(len(data)),size=len(entry))})})
        j=json.dumps(tree).encode();pad=b'\0'*((-len(j))%4)
        header=struct.pack('<II',4+len(j)+len(pad),len(j))+j+pad
        (self.root/'app.asar').write_bytes(struct.pack('<II',4,len(header))+header+data+entry)
        self.expected['asar']=True
    def test_unpacked(self):
        self.unpacked();self.assertFalse(v.app_identity(self.root,self.expected)['asar'])
    def test_packed(self):
        self.packed();self.assertTrue(v.app_identity(self.root,self.expected)['asar'])
    def test_wrong_profile(self):
        self.pkg['ktcDeploymentEnvironment']='production';self.unpacked()
        with self.assertRaisesRegex(ValueError,'not dedicated'):v.app_identity(self.root,self.expected)
    def test_wrong_version(self):
        self.pkg['version']='1.9.27';self.unpacked()
        with self.assertRaisesRegex(ValueError,'version/schema'):v.app_identity(self.root,self.expected)
    def test_missing_entry(self):
        self.unpacked();(self.root/'app/electron/launcher.cjs').unlink()
        with self.assertRaisesRegex(ValueError,'missing app member'):v.app_identity(self.root,self.expected)
    def test_wrong_layout(self):
        self.packed();self.expected['asar']=False
        with self.assertRaisesRegex(ValueError,'unpacked app layout'):v.app_identity(self.root,self.expected)
    def test_corrupt_asar(self):
        self.packed();(self.root/'app.asar').write_bytes(b'bad')
        with self.assertRaisesRegex(ValueError,'truncated ASAR'):v.app_identity(self.root,self.expected)
