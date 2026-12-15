"""Publish only reviewed dedicated acceptance archives; no production assets."""
import importlib.util
import json
import os
import pathlib
import subprocess
import tempfile

spec=importlib.util.spec_from_file_location('admission',pathlib.Path(__file__).with_name('archive-acceptance.py'))
a=importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
REPO='Nan1233/worker-management-system'
BRANCH='validation/task18-windows-office2016'
INDEX='docs/evidence/task18/ARTIFACT_INDEX.json'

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
    def metadata(self,id):
        return api(f'repos/{REPO}/actions/artifacts/{id}')
    def fetch(self,id,path):
        download(f'repos/{REPO}/actions/artifacts/{id}/zip',path)
    def release(self,tag,source):
        # Never reuse an existing tag without verifying its exact commit.
        listing=json.loads(gh('release','list','--repo',REPO,'--limit','100','--json','tagName'))
        if not any(x['tagName']==tag for x in listing):
            gh('release','create',tag,'--repo',REPO,'--target',source,'--draft','--prerelease','--title',tag,'--notes','Dedicated synthetic acceptance only; not production.')
        release=json.loads(gh('release','view',tag,'--repo',REPO,'--json','tagName,isDraft,isPrerelease,assets,targetCommitish'))
        a.require(release['targetCommitish']==source,'release source mismatch')
        # REST asset metadata contains the server digest.
        assets=api(f'repos/{REPO}/releases/tags/{tag}')['assets'] if not release['isDraft'] else None
        if assets is None:
            releases=api(f'repos/{REPO}/releases?per_page=100')
            rows=[x for x in releases if x['tag_name']==tag]
            a.require(len(rows)==1,'draft release lookup failed')
            assets=rows[0]['assets']
        return dict(tag_name=tag,draft=release['isDraft'],prerelease=release['isPrerelease'],assets=assets)
    def upload(self,tag,path):
        gh('release','upload',tag,str(path),'--repo',REPO)
    def retrieve(self,id,path):
        with path.open('xb') as out:
            subprocess.run(['gh','api',f'repos/{REPO}/releases/assets/{id}','-H','Accept: application/octet-stream'],stdout=out,check=True)
    def finalize(self,tag):
        gh('release','edit',tag,'--repo',REPO,'--draft=false','--prerelease','--latest=false')
        return gh('release','view',tag,'--repo',REPO,'--json','url','--jq','.url')

def main():
    a.require(os.environ.get('GITHUB_REPOSITORY')==REPO and os.environ.get('GITHUB_REF')=='refs/heads/'+BRANCH,'wrong execution context')
    a.require(api(f'repos/{REPO}')['private'] is False,'public repository required')
    path=pathlib.Path(INDEX)
    index=json.loads(path.read_text())
    with tempfile.TemporaryDirectory() as tmp:
        result=publish(index,int(os.environ['ACCEPTANCE_ARTIFACT_ID']),GitHub(),pathlib.Path(tmp))
    path.write_text(json.dumps(index,indent=2)+'\n')
    print(json.dumps(result))

if __name__=='__main__':main()
