"""Inspect actual NSIS payload offline, without launching the supplied executable."""
import hashlib
import json
import pathlib
import re
import shutil
import struct
import subprocess
import tempfile
import time
import stat

def require(ok,message):
    if not ok:
        raise ValueError(message)

def sha(p):
    with p.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()

def architecture(p):
    with p.open('rb') as f:
        h=f.read(64)
        require(len(h)==64 and h[:2]==b'MZ','invalid DOS header')
        off=struct.unpack_from('<I',h,60)[0]
        require(64<=off<=p.stat().st_size-26,'invalid PE offset')
        f.seek(off)
        h=f.read(26)
        require(h[:4]==b'PE\0\0','invalid PE signature')
        machine,magic=struct.unpack_from('<H',h,4)[0],struct.unpack_from('<H',h,24)[0]
        pair=(machine,magic)
        require(pair in ((0x14c,0x10b),(0x8664,0x20b)),'invalid or unsupported PE architecture')
        return 'x86' if pair==(0x14c,0x10b) else 'x64'

def tree_size(dest,limit):
    total=0
    for p in dest.rglob('*'):
        try:
            info=p.lstat()
        except FileNotFoundError:
            continue
        require(not stat.S_ISLNK(info.st_mode) and not (getattr(info,'st_file_attributes',0)&0x400) and p.resolve().is_relative_to(dest.resolve()),'unsafe extracted path')
        if stat.S_ISREG(info.st_mode):
            require(info.st_nlink==1,'extracted hardlink prohibited')
            total+=info.st_size
            require(total<=limit,'actual payload exceeds limit')
        else:
            require(stat.S_ISDIR(info.st_mode),'unexpected extracted file type')
    return total

def monitored_extract(cmd,dest,limit,timeout=180,interval=.05):
    # Poll the actual output tree during decompression, not just after exit.
    # This is a watchdog, not a hard filesystem quota; writes may overshoot
    # between samples. Only use for trusted, exact-hash-pinned inputs.
    deadline=time.monotonic()+timeout
    with subprocess.Popen(cmd,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL) as proc:
        try:
            while True:
                tree_size(dest,limit)
                status=proc.poll()
                if status is not None:
                    require(status==0,'payload extraction failed')
                    tree_size(dest,limit)
                    return
                require(time.monotonic()<deadline,'payload extraction timeout')
                time.sleep(interval)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=10)

def extract(archive,dest,tool):
    # Inspect archive inventory before extraction. Reject traversal, links and
    # ambiguous names. The tool is trusted, not provided by the inspected EXE.
    cmd=[tool,'l','-slt','-ba',str(archive)]
    listing=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',errors='strict',timeout=120)
    require(listing.returncode==0,'payload listing failed')
    names=set()
    total=0
    limit=2*1024**3
    for block in re.split(r'\r?\n\r?\n',listing.stdout):
        fields=dict(line.split(' = ',1) for line in block.splitlines() if ' = ' in line)
        if 'Path' not in fields: continue
        name=fields['Path'].replace('\\','/')
        rel=pathlib.PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and ':' not in name and bool(rel.parts),'unsafe payload path')
        require(name.casefold() not in names,'duplicate payload entry')
        names.add(name.casefold())
        require(not fields.get('Symbolic Link') and not fields.get('Hard Link'),'payload link prohibited')
        size=fields.get('Size','').strip()
        # NSIS listing can omit uncompressed size. Unknown is not zero;
        # enforce actual extracted size below, and cap trusted-input disk use.
        require(not size or re.fullmatch(r'[0-9]+',size),'invalid listed size')
        if size:total+=int(size)
        require(total<=limit,'payload exceeds limit')
    require(bool(names),'empty payload inventory')
    dest.mkdir()
    monitored_extract([tool,'x','-y','-o'+str(dest),str(archive)],dest,limit)

def read_asar(archive, names):
    # Electron ASAR pickle header; read only requested packed regular files.
    with archive.open('rb') as f:
        prefix=f.read(8)
        require(len(prefix)==8,'truncated ASAR')
        size,header_size=struct.unpack('<II',prefix)
        require(size==4 and 8<=header_size<=16*1024*1024,'invalid ASAR header size')
        header=f.read(header_size)
        require(len(header)==header_size,'truncated ASAR header')
        payload_size,json_size=struct.unpack_from('<II',header)
        require(payload_size==header_size-4 and 0<json_size<=header_size-8,'invalid ASAR pickle')
        tree=json.loads(header[8:8+json_size].decode('utf-8'))
        output={}
        for name in names:
            node=tree
            for part in name.split('/'):
                node=node.get('files',{}).get(part,{})
            require('offset' in node and 'size' in node and not node.get('unpacked') and 'link' not in node,'missing packed ASAR member: '+name)
            offset=int(node['offset']);length=node['size']
            require(isinstance(length,int) and 0<length<=16*1024*1024 and offset>=0 and 8+header_size+offset+length<=archive.stat().st_size,'invalid ASAR member bounds')
            f.seek(8+header_size+offset)
            output[name]=f.read(length)
        return output

def app_identity(resources,expected):
    require(isinstance(expected,dict) and type(expected.get('asar')) is bool,'explicit build ASAR configuration required')
    require(re.fullmatch(r'\d+\.\d+\.\d+',expected.get('version','')) is not None,'expected build version required')
    require(type(expected.get('schema')) is int and expected['schema'] in (1,2),'expected schema required')
    entry='electron/launcher.cjs'
    archive=resources/'app.asar'
    directory=resources/'app'
    if expected['asar']:
        require(archive.is_file() and not directory.exists(),'expected ASAR layout')
        files=read_asar(archive,['package.json',entry])
    else:
        require(directory.is_dir() and not archive.exists(),'expected unpacked app layout')
        files={}
        for name in ('package.json',entry):
            p=directory/name
            require(p.is_file() and not p.is_symlink() and p.resolve().is_relative_to(directory.resolve()),'missing app member: '+name)
            require(0<p.stat().st_size<=16*1024*1024,'invalid app member size')
            files[name]=p.read_bytes()
    pkg=json.loads(files['package.json'].decode('utf-8-sig'))
    require(pkg.get('name')=='ktc-production-control-desktop' and pkg.get('main')==entry,'application identity mismatch')
    require(pkg.get('version')==expected['version'] and pkg.get('ktcTask18Schema')==expected['schema'],'application version/schema mismatch')
    require(pkg.get('ktcAcceptanceProfile') is True and pkg.get('ktcTask18Package') is True and pkg.get('ktcDeploymentEnvironment')=='acceptance','not dedicated acceptance profile')
    return {'asar':expected['asar'],'version':pkg['version'],'schema':expected['schema'],'entry_sha256':hashlib.sha256(files[entry]).hexdigest(),'package_sha256':hashlib.sha256(files['package.json']).hexdigest()}

def verify_layers(outer,expected_sha,tool,expected):
    outer=outer.resolve()
    before=sha(outer)
    require(before==expected_sha.lower(),'outer hash mismatch')
    arch=architecture(outer)
    require(arch in ('x86','x64'),'unsupported outer wrapper')
    with tempfile.TemporaryDirectory(prefix='ktc-pe-') as tmp:
        root=pathlib.Path(tmp)
        extract(outer,root/'outer',tool)
        base=root/'outer'
        # electron-builder NSIS may expose the inner application directly
        # (portable), or retain the embedded app-64.7z archive (setup).
        archives=[p for p in base.rglob('*') if p.is_file() and p.name.lower() in ('app-64.7z','app-32.7z','app-arm64.7z')]
        require(not any(p.name.lower()!='app-64.7z' for p in archives),'non-x64 application archive present')
        require(len(archives)<=1,'ambiguous application archive')
        if archives:
            base=root/'inner'
            extract(archives[0],base,tool)
        apps=[p for p in base.rglob('*.exe') if p.name.casefold()=='ktc task18 acceptance.exe']
        require(len(apps)==1,'dedicated Electron executable missing or ambiguous')
        app=apps[0]
        require(architecture(app)=='x64','inner Electron must be x64 PE32+')
        identity=app_identity(app.parent/'resources',expected)
        require(sha(outer)==before,'outer changed during inspection')
        return {'outer_arch':arch,'outer_sha256':before,'inner_arch':'x64','inner_sha256':sha(app),'inner_name':app.name,'application':identity}

def main():
    import argparse,json
    p=argparse.ArgumentParser()
    p.add_argument('outer',type=pathlib.Path)
    p.add_argument('sha256')
    p.add_argument('--sevenzip',default=shutil.which('7z') or shutil.which('7zz'))
    p.add_argument('--version',required=True)
    p.add_argument('--schema',required=True,type=int)
    p.add_argument('--asar',action='store_true')
    a=p.parse_args()
    require(a.sevenzip,'trusted 7-Zip unavailable')
    print(json.dumps(verify_layers(a.outer,a.sha256,a.sevenzip,dict(asar=a.asar,version=a.version,schema=a.schema)),indent=2))

if __name__=='__main__':main()
