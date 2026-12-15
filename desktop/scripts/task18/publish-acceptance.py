"""Publish only reviewed dedicated acceptance archives; no production assets."""
import importlib.util
import json
import os
import pathlib
import subprocess
import tempfile
import re
import zipfile

spec=importlib.util.spec_from_file_location('admission',pathlib.Path(__file__).with_name('archive-acceptance.py'))
a=importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
REPO='Nan1233/worker-management-system'
BRANCH='validation/task18-windows-office2016'
INDEX='docs/evidence/task18/ARTIFACT_INDEX.json'

def require_final_evidence(bundle,review):
    spec=importlib.util.spec_from_file_location('final_evidence',pathlib.Path(__file__).with_name('final-delivery-evidence.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module.admission(bundle,review)

def select(index, artifact_id):
    a.require(index['repository']==REPO and index['branch']==BRANCH,'wrong index')
    entries=[x for x in index['artifacts'] if x.get('artifact_id')==artifact_id]
    a.require(len(entries)==1,'missing or duplicate index entry')
    e=entries[0]
    a.require(e['type']=='dedicated synthetic acceptance ZIP','not dedicated acceptance')
    a.require(e['public_review']=='APPROVED' and e['zero_cost_verified'] is True,'publication not approved')
    a.require(e.get('reviewed_sha256')==e['sha256'] and bool(e.get('review_evidence')),'missing byte-bound review')
    return e

def gh(*args):
    return subprocess.check_output(['gh',*args],text=True).strip()

def api(endpoint):
    return json.loads(gh('api',endpoint))

def download(endpoint, target):
    with target.open('xb') as out:
        subprocess.run(['gh','api',endpoint],stdout=out,check=True)

def publish(index, artifact_id, client, root):
    e=select(index,artifact_id)
    metadata=client.metadata(artifact_id)
    tag=a.admit(e,metadata,REPO)
    name='dedicated-acceptance.zip'
    archive=root/name
    client.fetch(artifact_id,archive)
    names=a.verify_archive(archive,e)
    a.require(sorted(names)==sorted(e['reviewed_inventory']),'inventory review mismatch')
    a.require(not any('KTC-Production-Control' in n or n.lower().endswith(('latest.yml','latest.yaml')) for n in names),'production asset prohibited')
    with tempfile.TemporaryDirectory() as tmp:
        extracted=pathlib.Path(tmp)
        with zipfile.ZipFile(archive) as z:z.extractall(extracted)
        require_final_evidence(extracted,e)
    release=client.release(tag,e['source'])
    a.require(release['tag_name']==tag and release['draft'] is True and release['prerelease'] is True,'unexpected release state')
    if not a.existing_asset(release['assets'],name,e):
        client.upload(tag,archive)
    release=client.release(tag,e['source'])
    a.require(a.existing_asset(release['assets'],name,e),'asset missing')
    asset=next(x for x in release['assets'] if x['name']==name)
    copy=root/'downloaded.zip'
    client.retrieve(asset['id'],copy)
    a.verify_archive(copy,e)
    url=client.finalize(tag)
    e.update(release_url=url,release_tag=tag,verified_sha256=e['sha256'],storage_status='VERIFIED')
    return e

class GitHub:
    def __init__(self, repository=REPO):
        self.repository=repository
    def metadata(self,id):
        return api(f'repos/{self.repository}/actions/artifacts/{id}')
    def fetch(self,id,path):
        download(f'repos/{self.repository}/actions/artifacts/{id}/zip',path)
    def release(self,tag,source):
        # Never reuse an existing tag without verifying its exact commit.
        listing=json.loads(gh('release','list','--repo',self.repository,'--limit','100','--json','tagName'))
        if not any(x['tagName']==tag for x in listing):
            gh('release','create',tag,'--repo',self.repository,'--target',source,'--draft','--prerelease','--title',tag,'--notes','Dedicated synthetic acceptance only; not production.')
        release=json.loads(gh('release','view',tag,'--repo',self.repository,'--json','tagName,isDraft,isPrerelease,assets,targetCommitish'))
        a.require(release['targetCommitish']==source,'release source mismatch')
        # REST asset metadata contains the server digest.
        assets=api(f'repos/{self.repository}/releases/tags/{tag}')['assets'] if not release['isDraft'] else None
        if assets is None:
            releases=api(f'repos/{self.repository}/releases?per_page=100')
            rows=[x for x in releases if x['tag_name']==tag]
            a.require(len(rows)==1,'draft release lookup failed')
            assets=rows[0]['assets']
        return dict(tag_name=tag,draft=release['isDraft'],prerelease=release['isPrerelease'],assets=assets)
    def upload(self,tag,path):
        gh('release','upload',tag,str(path),'--repo',self.repository)
    def retrieve(self,id,path):
        with path.open('xb') as out:
            subprocess.run(['gh','api',f'repos/{self.repository}/releases/assets/{id}','-H','Accept: application/octet-stream'],stdout=out,check=True)
    def finalize(self,tag):
        gh('release','edit',tag,'--repo',self.repository,'--draft=false','--prerelease','--latest=false')
        return gh('release','view',tag,'--repo',self.repository,'--json','url','--jq','.url')

def private_target(review,client):
    a.require(review.get('status')=='APPROVED' and review.get('internal_distribution_approved') is True and review.get('zero_cost_verified') is True and review.get('dependency_license_review') is True and bool(review.get('review_evidence')),'private distribution not approved')
    target=review.get('target_repository')
    a.require(isinstance(target,str) and re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+',target) and target.lower()!=REPO.lower(),'invalid separate release repository')
    a.require(client.repository==target,'destination mismatch')
    info=api(f'repos/{target}')
    a.require(info['full_name'].lower()==target.lower() and info['private'] is True and info['visibility']=='private','private target required')
    a.require(info['id']==review.get('target_repository_id'),'target repository identity mismatch')
    a.require(info.get('permissions',{}).get('push') is True,'target write permission missing')
    commit=review.get('target_commit')
    a.require(isinstance(commit,str) and re.fullmatch('[a-f0-9]{40}',commit),'approved target commit required')
    a.require(api(f'repos/{target}/commits/{commit}')['sha']==commit,'target commit missing')
    return commit

def publish_private(bundle,review,client,root):
    target_commit=private_target(review,client)
    a.require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')=='refs/heads/'+BRANCH,'wrong execution context')
    source=os.environ['GITHUB_SHA'];run=int(os.environ['GITHUB_RUN_ID'])
    # Build-time authorization is tied to the exact source tree, not an invented byte review.
    tree=subprocess.check_output(['git','rev-parse','HEAD:desktop'],text=True).strip()
    a.require(tree==review.get('approved_tree'),'reviewed source tree changed')
    m=json.loads((bundle/'delivery-manifest.json').read_text(encoding='utf-8-sig'))
    audit=json.loads((bundle/'delivery-audit.json').read_text(encoding='utf-8-sig'))
    a.require(m['source']==source and m['run']==run and m['synthetic'] is True and audit['status']=='PASS' and len(audit['files'])==15,'invalid same-run delivery')
    a.require((bundle/'fixture-contract-audit.txt').read_text(encoding='utf-8-sig').count('TASK18_FIXTURE_CONTRACT_PASS ')==9,'fixture gate evidence missing')
    a.require((bundle/'provenance.txt').read_text(encoding='utf-8-sig').strip()=='PASS embedded manifest pair','GUI provenance missing')
    a.require(sum(x.startswith('PASS ') for x in (bundle/'self-test.txt').read_text(encoding='utf-8-sig').splitlines())==12,'GUI self-test missing')
    approved=review.get('reviewed_inventory')
    a.require(isinstance(approved,list) and len(approved)==len(set(approved)),'approved inventory missing')
    actual=sorted(str(p.relative_to(bundle)).replace('\\','/') for p in bundle.rglob('*') if p.is_file())
    a.require(actual==sorted(approved),'inventory differs from approved contract')
    a.require(not any('ktc-production-control' in n.lower() or n.lower().endswith(('latest.yml','latest.yaml')) for n in actual),'production asset prohibited')
    checks={}
    for line in (bundle/'checksums.sha256').read_text(encoding='utf-8-sig').splitlines():
        digest,name=line.split('  ',1)
        a.require(name not in checks and re.fullmatch('[a-fA-F0-9]{64}',digest),'invalid checksum inventory')
        checks[name]=digest.lower()
    a.require(set(checks)=={n for n in actual if not n.startswith('final-evidence/') and n!='checksums.sha256'},'checksum inventory mismatch')
    for name,digest in checks.items():
        p=bundle/name
        a.require(not p.is_symlink() and p.resolve().is_relative_to(bundle.resolve()) and a.digest(p)==digest,'bundle hash mismatch')
    require_final_evidence(bundle,review)
    archive=root/'dedicated-acceptance.zip'
    with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_STORED) as z:
        for name in actual:z.write(bundle/name,name)
    entry=dict(bytes=archive.stat().st_size,sha256=a.digest(archive))
    a.require(sorted(a.verify_archive(archive,entry))==actual,'archive inventory mismatch')
    tag='acceptance-task18-'+str(run)
    private_target(review,client)
    release=client.release(tag,target_commit)
    a.require(release['tag_name']==tag and release['draft'] is True and release['prerelease'] is True,'unexpected release state')
    a.require(all(x['name']==archive.name for x in release['assets']),'unexpected release asset')
    if not a.existing_asset(release['assets'],archive.name,entry):
        private_target(review,client)
        client.upload(tag,archive)
    release=client.release(tag,target_commit)
    a.require(release['tag_name']==tag and release['draft'] is True and release['prerelease'] is True,'unexpected release state after upload')
    a.require(len(release['assets'])==1 and a.existing_asset(release['assets'],archive.name,entry),'asset missing or unexpected inventory')
    asset=next(x for x in release['assets'] if x['name']==archive.name)
    downloaded=root/'downloaded.zip';client.retrieve(asset['id'],downloaded)
    a.require(sorted(a.verify_archive(downloaded,entry))==actual,'download inventory mismatch')
    private_target(review,client)
    url=client.finalize(tag)
    # No public runner log of private repository URL or access token.
    print(json.dumps(dict(status='VERIFIED_PRIVATE_RELEASE',source=source,run=run,sha256=entry['sha256'],bytes=entry['bytes'],inventory_count=len(actual))))
    return url

def main():
    import sys
    if len(sys.argv)==3 and sys.argv[1]=='--private-bundle':
        review=json.loads(pathlib.Path('docs/evidence/task18/private-distribution-review.json').read_text())
        with tempfile.TemporaryDirectory() as tmp:
            publish_private(pathlib.Path(sys.argv[2]).resolve(),review,GitHub(review.get('target_repository')),pathlib.Path(tmp))
        return
    a.require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')=='refs/heads/'+BRANCH,'wrong execution context')
    a.require(api(f'repos/{REPO}')['private'] is False,'public repository required')
    path=pathlib.Path(INDEX)
    index=json.loads(path.read_text())
    with tempfile.TemporaryDirectory() as tmp:
        result=publish(index,int(os.environ['ACCEPTANCE_ARTIFACT_ID']),GitHub(),pathlib.Path(tmp))
    path.write_text(json.dumps(index,indent=2)+'\n')
    print(json.dumps(result))

if __name__=='__main__':main()
