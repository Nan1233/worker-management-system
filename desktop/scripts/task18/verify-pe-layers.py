"""Inspect actual NSIS payload offline, without launching the supplied executable."""
import hashlib
import pathlib
import re
import shutil
import struct
import subprocess
import tempfile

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

def extract(archive,dest,tool):
    # Inspect archive inventory before extraction. Reject traversal, links and
    # ambiguous names. The tool is trusted, not provided by the inspected EXE.
    cmd=[tool,'l','-slt','-ba',str(archive)]
    listing=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',errors='strict',timeout=120)
    require(listing.returncode==0,'payload listing failed')
    names=set()
    total=0
    for block in re.split(r'\r?\n\r?\n',listing.stdout):
        fields=dict(line.split(' = ',1) for line in block.splitlines() if ' = ' in line)
        if 'Path' not in fields: continue
        name=fields['Path'].replace('\\','/')
        rel=pathlib.PurePosixPath(name)
        require(not rel.is_absolute() and '..' not in rel.parts and ':' not in name and bool(rel.parts),'unsafe payload path')
        require(name.casefold() not in names,'duplicate payload entry')
        names.add(name.casefold())
        require(not fields.get('Symbolic Link') and not fields.get('Hard Link'),'payload link prohibited')
        total+=int(fields.get('Size','0'))
        require(total<=2*1024**3,'payload exceeds limit')
    require(bool(names),'empty payload inventory')
    dest.mkdir()
    result=subprocess.run([tool,'x','-y','-o'+str(dest),str(archive)],capture_output=True,timeout=180)
    require(result.returncode==0,'payload extraction failed')
    for p in dest.rglob('*'):
        require(not p.is_symlink() and p.resolve().is_relative_to(dest.resolve()),'unsafe extracted path')
        if p.is_file():require(p.stat().st_nlink==1,'extracted hardlink prohibited')

def verify_layers(outer,expected_sha,tool):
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
        require((app.parent/'resources'/'app.asar').is_file(),'Electron app.asar missing')
        require(sha(outer)==before,'outer changed during inspection')
        return {'outer_arch':arch,'outer_sha256':before,'inner_arch':'x64','inner_sha256':sha(app),'inner_name':app.name}

def main():
    import argparse,json
    p=argparse.ArgumentParser()
    p.add_argument('outer',type=pathlib.Path)
    p.add_argument('sha256')
    p.add_argument('--sevenzip',default=shutil.which('7z') or shutil.which('7zz'))
    a=p.parse_args()
    require(a.sevenzip,'trusted 7-Zip unavailable')
    print(json.dumps(verify_layers(a.outer,a.sha256,a.sevenzip),indent=2))

if __name__=='__main__':main()
