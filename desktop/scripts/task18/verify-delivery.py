"""Offline verification of locally retained synthetic evidence. No app execution."""
import argparse, hashlib, json, pathlib, struct, zipfile, xml.etree.ElementTree as ET
def require(ok, msg):
    if not ok: raise ValueError(msg)
def digest(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
def checked(root,name,sha):
    require(isinstance(name,str) and '\\' not in name,'unsafe name')
    p=root/name
    require(not pathlib.PurePosixPath(name).is_absolute() and '..' not in pathlib.PurePosixPath(name).parts,'unsafe path')
    require(p.is_file() and p.resolve().is_relative_to(root.resolve()) and not p.is_symlink(),'missing or unsafe file')
    require(digest(p)==sha.lower(),'hash mismatch: '+name)
    return p
def pe(p):
    with p.open('rb') as f:
        h=f.read(64);require(len(h)==64 and h[:2]==b'MZ','invalid DOS header')
        off=struct.unpack_from('<I',h,60)[0];require(64<=off<=p.stat().st_size-26,'invalid PE offset')
        f.seek(off);h=f.read(26)
        require(h[:4]==b'PE\0\0' and struct.unpack_from('<H',h,4)[0]==0x8664 and struct.unpack_from('<H',h,24)[0]==0x20b,'not x64 PE32+')
def xlsx(p):
    with zipfile.ZipFile(p) as z:
        require(z.testzip() is None,'ZIP CRC failure')
        require(len(z.namelist())==len(set(z.namelist())),'duplicate ZIP entry')
        require(all(not pathlib.PurePosixPath(n).is_absolute() and '..' not in pathlib.PurePosixPath(n).parts for n in z.namelist()),'unsafe ZIP entry')
        root=ET.fromstring(z.read('xl/workbook.xml'))
        ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        require(any(x.get('name')=='_KTC_SYNC' and x.get('state')=='veryHidden' for x in root.findall('m:sheets/m:sheet',ns)),'missing veryHidden metadata')
def main():
    ap=argparse.ArgumentParser();ap.add_argument('root',type=pathlib.Path);ap.add_argument('manifest',type=pathlib.Path);a=ap.parse_args()
    m=json.loads(a.manifest.read_text(encoding='utf-8-sig'));rows=[]
    require(len(m['files'])==3,'three EXEs required')
    require({x['name'] for x in m['files']}=={'1.9.26/KTC-Task18-Setup.exe','1.9.26/KTC-Task18-Portable.exe','1.9.27/KTC-Task18-Setup.exe'},'wrong EXE set')
    for x in m['files']:
        p=checked(a.root,x['name'],x['sha256']);require(p.stat().st_size==x['size'],'size mismatch');pe(p);rows.append({'name':x['name'],'sha256':digest(p)})
    print(json.dumps({'status':'PASS','scope':'EXE byte integrity and PE format only','files':rows},indent=2))
if __name__=='__main__':main()
