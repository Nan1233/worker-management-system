import importlib.util
import pathlib
import shutil
import tempfile
import unittest
import zipfile
import publisher_fixture as fixture

spec=importlib.util.spec_from_file_location('publisher',pathlib.Path(__file__).with_name('publish-acceptance.py'))
p=importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class Client:
    def __init__(self, fixture, entry):
        self.fixture=fixture
        self.e=entry
        self.assets=[]
        self.uploads=0
        self.finalized=False
        self.corrupt=False
    def metadata(self,id):
        e=self.e
        return dict(id=id,expired=False,size_in_bytes=e['bytes'],digest='sha256:'+e['sha256'],workflow_run=dict(id=e['run'],head_sha=e['source'],head_branch=p.BRANCH))
    def fetch(self,id,path): shutil.copyfile(self.fixture,path)
    def release(self,tag,source): return dict(tag_name=tag,draft=True,prerelease=True,assets=self.assets)
    def upload(self,tag,path):
        self.uploads+=1
        self.assets.append(dict(id=3,name=path.name,size=path.stat().st_size,digest='sha256:'+p.a.digest(path)))
    def retrieve(self,id,path):
        shutil.copyfile(self.fixture,path)
        if self.corrupt: path.write_bytes(b'broken')
    def finalize(self,tag):
        self.finalized=True
        return 'https://example.invalid/'+tag

class PublisherTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=pathlib.Path(tmp.name)
        self.fixture=self.root/'input.zip'
        bundle=self.root/'bundle';bundle.mkdir();(bundle/'synthetic.txt').write_text('test')
        review={};names=fixture.add(bundle,review,'a'*40,2)
        with zipfile.ZipFile(self.fixture,'w') as z:
            for name in names:z.write(bundle/name,name)
        sha=p.a.digest(self.fixture)
        self.e=dict(type='dedicated synthetic acceptance ZIP',artifact_id=1,run=2,source='a'*40,bytes=self.fixture.stat().st_size,sha256=sha,reviewed_sha256=sha,review_evidence='review',reviewed_inventory=names,public_review='APPROVED',zero_cost_verified=True)
        self.e.update(review)
        self.index=dict(repository=p.REPO,branch=p.BRANCH,artifacts=[self.e])
        self.client=Client(self.fixture,self.e)
    def run_publish(self): return p.publish(self.index,1,self.client,self.root)
    def test_success(self):
        self.assertEqual(self.run_publish()['storage_status'],'VERIFIED')
        self.assertEqual(self.client.uploads,1)
        self.assertTrue(self.client.finalized)
    def test_existing(self):
        self.client.assets=[dict(id=3,name='dedicated-acceptance.zip',size=self.e['bytes'],digest='sha256:'+self.e['sha256'])]
        self.run_publish()
        self.assertEqual(self.client.uploads,0)
    def test_corrupt_download(self):
        self.client.corrupt=True
        with self.assertRaises(ValueError):self.run_publish()
        self.assertFalse(self.client.finalized)
        self.assertNotIn('release_url',self.e)
    def test_conflicting_asset(self):
        self.client.assets=[dict(id=3,name='dedicated-acceptance.zip',size=1,digest='sha256:'+'0'*64)]
        with self.assertRaises(ValueError):self.run_publish()
        self.assertEqual(self.client.uploads,0)
    def test_blocked(self):
        self.e['public_review']='BLOCKED'
        with self.assertRaises(ValueError):self.run_publish()
        self.assertEqual(self.client.uploads,0)
    def test_legacy(self):
        self.e['type']='legacy scoped synthetic ZIP with production-profile binaries'
        with self.assertRaises(ValueError):self.run_publish()
    def test_inventory(self):
        self.e['reviewed_inventory']=[]
        with self.assertRaises(ValueError):self.run_publish()
        self.assertEqual(self.client.uploads,0)
if __name__=='__main__':unittest.main()
