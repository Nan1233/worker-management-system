"""Assemble fresh same-run raw evidence, never substitute historical digests."""
import hashlib,json,os,pathlib,shutil,sys
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
def sha(p):
    with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def main():
    desktop=pathlib.Path(sys.argv[1]).resolve()
    out=pathlib.Path(sys.argv[2]).resolve()
    out.mkdir()
    evidence=desktop/'task18-packaged-evidence'
    build=read(evidence/'build-manifest.json')
    result=read(evidence/'results.json')
    source=os.environ['GITHUB_SHA']
    if build['sha']!=source or result['source']!=source or result['status']!='PASS':raise ValueError('wrong runtime provenance')
    config=read(desktop/'electron-builder.task18.json')
    build['asar']=config['asar']
    m=dict(synthetic=True,source=source,run=int(os.environ['GITHUB_RUN_ID']),build=build,files=build['files'],snapshots=[],workbooks=[])
    def copy(src,name):
        dst=out/name;dst.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(src,dst);return dst
    for x in m['files']:
        dst=copy(desktop/'release-task18'/x['name'],x['name'])
        if sha(dst)!=x['sha256'].lower() or dst.stat().st_size!=x['size']:raise ValueError('build digest mismatch')
    for phase in ('setup-initial','setup-restart','setup-upgrade','setup-rollback','portable-initial','portable-restart'):
        folder=evidence/phase
        audit=read(folder/'independent-after.json')
        name=phase+'/after.sqlite'
        dst=copy(folder/'after.sqlite',name)
        if sha(dst)!=audit['sha256'].lower():raise ValueError('snapshot digest mismatch')
        m['snapshots'].append(dict(phase=phase,name=name,sha256=sha(dst),identity=audit['identity'],schema=audit['schema'],revision=audit['revision']))
        basename='final-MAI.xlsx' if phase.endswith('-initial') else ('upgrade-MAI.xlsx' if phase=='setup-upgrade' else 'restart-MAI.xlsx')
        name=phase+'/'+basename
        dst=copy(folder/basename,name)
        m['workbooks'].append(dict(phase=phase,name=name,sha256=sha(dst)))
    (out/'delivery-manifest.json').write_text(json.dumps(m,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(m,indent=2))
if __name__=='__main__':main()
