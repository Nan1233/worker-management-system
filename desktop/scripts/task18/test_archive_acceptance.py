import importlib.util
import pathlib
import tempfile
import unittest
import zipfile

spec = importlib.util.spec_from_file_location('archive', pathlib.Path(__file__).with_name('archive-acceptance.py'))
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)

class ArchiveTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = pathlib.Path(tmp.name)/'test.zip'
        with zipfile.ZipFile(self.path,'w') as z:
            z.writestr('fixture.txt','synthetic')
        sha = a.digest(self.path)
        self.e = dict(public_review='APPROVED', zero_cost_verified=True, artifact_id=1, run=2, source='a'*40, bytes=self.path.stat().st_size, sha256=sha, reviewed_sha256=sha)
        self.m = dict(id=1,expired=False,size_in_bytes=self.e['bytes'],digest='sha256:'+sha,workflow_run=dict(id=2,head_sha='a'*40,head_branch='validation/task18-windows-office2016'))
    def admit(self):
        return a.admit(self.e,self.m,'Nan1233/worker-management-system')
    def test_valid(self):
        self.assertEqual(self.admit(),'acceptance-task18-2')
        self.assertEqual(a.verify_archive(self.path,self.e),['fixture.txt'])
    def test_unapproved(self):
        self.e['public_review']='BLOCKED'
        with self.assertRaises(ValueError): self.admit()
    def test_cost(self):
        self.e['zero_cost_verified']=False
        with self.assertRaises(ValueError): self.admit()
    def test_source(self):
        self.m['workflow_run']['head_sha']='b'*40
        with self.assertRaises(ValueError): self.admit()
    def test_run(self):
        self.m['workflow_run']['id']=3
        with self.assertRaises(ValueError): self.admit()
    def test_hash(self):
        self.e['sha256']='0'*64
        with self.assertRaises(ValueError): a.verify_archive(self.path,self.e)
    def test_existing(self):
        asset=dict(name='test.zip',size=self.e['bytes'],digest='sha256:'+self.e['sha256'])
        self.assertTrue(a.existing_asset([asset],'test.zip',self.e))
        self.assertFalse(a.existing_asset([],'test.zip',self.e))
        with self.assertRaises(ValueError): a.existing_asset([asset,asset],'test.zip',self.e)
        asset['digest']='sha256:'+'0'*64
        with self.assertRaises(ValueError): a.existing_asset([asset],'test.zip',self.e)
if __name__=='__main__': unittest.main()
