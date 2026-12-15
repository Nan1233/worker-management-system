"""Private release admission and transport tests; no live network or GitHub writes."""
import importlib.util,json,os,pathlib,tempfile,unittest,shutil
from unittest.mock import patch
import publisher_fixture as fixture
spec=importlib.util.spec_from_file_location('publisher',pathlib.Path(__file__).with_name('publish-acceptance.py'))
p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
class Transport:
    repository='example/acceptance-private'
    def __init__(self):
        self.assets=[];self.calls=[];self.corrupt=False;self.extra=False;self.tag=None
    def release(self,tag,source):
        self.calls.append('draft');self.tag=tag
        if self.extra and self.assets:self.assets.append(dict(name='unexpected.exe'))
        return dict(tag_name=tag,draft=True,prerelease=True,assets=self.assets)
    def upload(self,tag,path):
        self.calls.append('upload');self.data=path.read_bytes()
        self.assets=[dict(id=1,name=path.name,size=len(self.data),digest='sha256:'+p.a.digest(path))]
    def retrieve(self,id,path):
        self.calls.append('download');path.write_bytes(b'corrupt' if self.corrupt else self.data)
    def finalize(self,tag):
        self.calls.append('finalize');return 'https://example.invalid/internal'
class PrivateTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=pathlib.Path(t.name)
        self.bundle=self.root/'bundle';self.bundle.mkdir()
        self.client=Transport()
        self.info=dict(full_name=self.client.repository,private=True,visibility='private',id=123,permissions=dict(push=True))
        self.commit='b'*40
        self.review=dict(status='APPROVED',internal_distribution_approved=True,zero_cost_verified=True,dependency_license_review=True,review_evidence='synthetic approval for test only',target_repository=self.client.repository,target_repository_id=123,target_commit=self.commit,approved_tree='c'*40)
        self.write('delivery-manifest.json',json.dumps(dict(source='a'*40,run=5,synthetic=True)))
        self.write('delivery-audit.json',json.dumps(dict(status='PASS',files=[{}]*15)))
        self.write('fixture-contract-audit.txt','TASK18_FIXTURE_CONTRACT_PASS synthetic\n'*9)
        self.write('provenance.txt','PASS embedded manifest pair')
        self.write('self-test.txt','PASS synthetic\n'*12)
        self.write('KTC-Task18-Acceptance.exe','synthetic transport bytes, not actual executable')
        names=sorted(x.name for x in self.bundle.iterdir())
        self.write('checksums.sha256','\n'.join(p.a.digest(self.bundle/n)+'  '+n for n in names))
        self.review['reviewed_inventory']=fixture.add(self.bundle,self.review,'a'*40,5)
        env=patch.dict(os.environ,dict(GITHUB_REPOSITORY=p.REPO,GITHUB_REF='refs/heads/'+p.BRANCH,GITHUB_SHA='a'*40,GITHUB_RUN_ID='5'));env.start();self.addCleanup(env.stop)
        api=patch.object(p,'api',side_effect=lambda endpoint:self.info if endpoint==f'repos/{self.client.repository}' else dict(sha=self.commit));api.start();self.addCleanup(api.stop)
        git=patch.object(p.subprocess,'check_output',return_value='c'*40);git.start();self.addCleanup(git.stop)
    def write(self,n,s): (self.bundle/n).write_text(s,encoding='utf8')
    def run_publish(self):return p.publish_private(self.bundle,self.review,self.client,self.root)
    def reject(self,message):
        with self.assertRaisesRegex(ValueError,message):self.run_publish()
        self.assertNotIn('finalize',self.client.calls)
    def test_public(self):
        self.info.update(private=False,visibility='public');self.reject('private target');self.assertFalse(self.client.calls)
    def test_wrong_id(self):
        self.info['id']=999;self.reject('identity mismatch')
    def test_wrong_commit(self):
        self.commit='d'*40;self.reject('target commit missing')
    def test_no_permission(self):
        self.info['permissions']['push']=False;self.reject('write permission')
    def test_blocked_approval(self):
        self.review['internal_distribution_approved']=False;self.reject('not approved')
    def test_wrong_source(self):
        self.write('delivery-manifest.json',json.dumps(dict(source='d'*40,run=5,synthetic=True)));self.reject('same-run delivery')
    def test_wrong_inventory(self):
        self.write('unreviewed.txt','extra');self.reject('inventory differs')
    def test_wrong_sha(self):
        self.write('KTC-Task18-Acceptance.exe','tampered');self.reject('bundle hash mismatch')
    def test_wrong_trust(self):
        self.write('provenance.txt','BLOCK_TRUST');self.reject('GUI provenance')
    def test_bad_download(self):
        self.client.corrupt=True;self.reject('archive hash mismatch');self.assertIn('download',self.client.calls)
    def test_extra_release_asset(self):
        self.client.extra=True;self.reject('unexpected inventory')
    def test_success(self):
        self.assertEqual(self.run_publish(),'https://example.invalid/internal')
        self.assertEqual(self.client.calls,['draft','upload','draft','download','finalize'])
if __name__=='__main__':unittest.main()
