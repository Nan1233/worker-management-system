"""Independent offline verification of synthetic delivery files; never launches EXEs."""
import argparse, hashlib, json, pathlib, re, struct, subprocess, zipfile, importlib.util, shutil
import xml.etree.ElementTree as ET

def require(ok, msg):
    if not ok:
        raise ValueError(msg)

def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f,'sha256').hexdigest()

def checked(root,name,sha):
    require(isinstance(name,str) and '\\' not in name and ':' not in name,'unsafe name')
    rel=pathlib.PurePosixPath(name)
    require(not rel.is_absolute() and '..' not in rel.parts and bool(rel.parts),'unsafe path')
    p=root.joinpath(*rel.parts)
    require(p.is_file() and p.resolve()==p.absolute() and p.resolve().is_relative_to(root.resolve()),'missing or unsafe file')
    require(p.stat().st_nlink==1,'hardlink not allowed')
    require(isinstance(sha,str) and re.fullmatch(r'[a-fA-F0-9]{64}',sha),'invalid SHA256')
    require(digest(p)==sha.lower(),'hash mismatch: '+name)
    return p

def pe(p):
    with p.open('rb') as f:
        h=f.read(64);require(len(h)==64 and h[:2]==b'MZ','invalid DOS header')
        off=struct.unpack_from('<I',h,60)[0];require(64<=off<=p.stat().st_size-26,'invalid PE offset')
        f.seek(off);h=f.read(26)
        require(h[:4]==b'PE\0\0' and struct.unpack_from('<H',h,4)[0]==0x8664 and struct.unpack_from('<H',h,24)[0]==0x20b,'not x64 PE32+')

def xlsx(p,expected):
    ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
    rn='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
    with zipfile.ZipFile(p) as z:
        names=z.namelist()
        require(len(names)==len(set(names)),'duplicate ZIP entry')
        require(all(not pathlib.PurePosixPath(n).is_absolute() and '..' not in pathlib.PurePosixPath(n).parts and '\\' not in n for n in names),'unsafe ZIP entry')
        require(sum(i.file_size for i in z.infolist())<=128*1024*1024,'oversize workbook')
        require(z.testzip() is None,'ZIP CRC failure')
        root=ET.fromstring(z.read('xl/workbook.xml'))
        sheets=root.findall('m:sheets/m:sheet',ns)
        matches=[x for x in sheets if x.get('name')=='_KTC_SYNC']
        require(len(matches)==1 and matches[0].get('state')=='veryHidden','missing veryHidden metadata')
        rels=ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
        def sheet_xml(sheet):
            links=[r for r in rels if r.get('Id')==sheet.get(rn)]
            require(len(links)==1 and links[0].get('TargetMode')!='External','invalid worksheet relationship')
            target=links[0].get('Target')
            require(target and '..' not in pathlib.PurePosixPath(target).parts,'unsafe worksheet target')
            return ET.fromstring(z.read(target.lstrip('/') if target.startswith('/') else 'xl/'+target))
        strings=[]
        if 'xl/sharedStrings.xml' in names:
            strings=[''.join(t.text or '' for t in x.findall('.//m:t',ns)) for x in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si',ns)]
        def value(cell):
            v=cell.find('m:v',ns)
            if cell.get('t')=='inlineStr': return ''.join(t.text or '' for t in cell.findall('.//m:t',ns))
            if v is None: return None
            if cell.get('t')=='s': return strings[int(v.text)]
            return v.text
        def cell_values(sheet):
            cells={}
            for c in sheet.findall('.//m:c',ns):
                address=c.get('r')
                require(address and address not in cells,'duplicate cell or missing address')
                cells[address]=value(c)
            return cells
        meta=sheet_xml(matches[0])
        cells=cell_values(meta)
        cfg=json.loads(cells['A1'])
        require(cfg['sheetName']==expected['sheet'],'sheet metadata mismatch')
        require(cells.get('A3')==str(expected['id']),'metadata report identity mismatch')
        require(cells.get('B3')==expected['updated_at'],f"metadata version mismatch: {p.parent.name}/{p.name}, actual={cells.get('B3')!r}, expected={expected['updated_at']!r}")
        require(json.loads(cells['D3'])['tt_ok']==expected['output'],'metadata output mismatch')
        require(not any(re.fullmatch(r'A[4-9]\d*|A[1-9]\d+',k) and v not in (None,'') for k,v in cells.items()),'duplicate metadata report')
        visible=[x for x in sheets if x.get('name')==expected['sheet']]
        require(len(visible)==1 and visible[0].get('state','visible')=='visible','missing visible sheet')
        columns={x['key']:x['index'] for x in cfg['columns']}
        def letter(i):
            out=''
            while i:
                i,j=divmod(i-1,26);out=chr(65+j)+out
            return out
        data=sheet_xml(visible[0])
        vals=cell_values(data)
        ids=[k for k,v in vals.items() if re.fullmatch(letter(columns['id'])+r'\d+',k) and int(re.search(r'\d+$',k).group())>=3 and v not in (None,'')]
        require(len(ids)==1 and vals[ids[0]]==str(expected['id']),'visible report count or identity mismatch')
        row=re.search(r'\d+$',ids[0]).group()
        require(float(vals[letter(columns['ok'])+row])==expected['output'],'visible output mismatch')
        require(not any(c.get('t')=='e' for c in data.findall('.//m:c',ns)),'cached Excel error')

def sqlite_snapshot(p,expected):
    before=digest(p)
    require(before==expected['sha256'].lower(),'SQLite manifest hash mismatch')
    require(re.fullmatch(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',expected['identity']),'invalid expected identity')
    cmd=['node',str(pathlib.Path(__file__).with_name('verify-snapshot.cjs')),str(p),str(expected['schema']),str(expected['revision']),expected['identity']]
    result=subprocess.run(cmd,capture_output=True,text=True,timeout=30)
    require(result.returncode==0,'SQLite independent verification failed')
    audit=json.loads(result.stdout)
    require(audit['identity']==expected['identity'] and audit['schema']==expected['schema'] and audit['revision']==expected['revision'],'SQLite identity/schema/revision mismatch')
    require(audit['count']==1 and audit['integrity']=='ok' and audit['semantics']['score'] is None and audit['semantics']['deduction']==0,'SQLite semantics mismatch')
    require(audit['sha256']==before==digest(p),'SQLite hash changed')
    return audit

def packaged_pe(p, expected_sha, expected):
    spec=importlib.util.spec_from_file_location('pe_layers',pathlib.Path(__file__).with_name('verify-pe-layers.py'))
    layers=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(layers)
    bundled=pathlib.Path(__file__).with_name('runtime')/'7z.exe'
    tool=str(bundled) if bundled.is_file() else (shutil.which('7z') or shutil.which('7zz'))
    require(tool,'trusted 7-Zip unavailable')
    return layers.verify_layers(p,expected_sha,tool,expected)

def verify(root,m):
    root=root.resolve()
    require(m.get('synthetic') is True,'synthetic manifest required')
    require(len(m['files'])==3 and {x['name'] for x in m['files']}=={'1.9.26/KTC-Task18-Setup.exe','1.9.26/KTC-Task18-Portable.exe','1.9.27/KTC-Task18-Setup.exe'},'wrong EXE set')
    rows=[]
    for x in m['files']:
        p=checked(root,x['name'],x['sha256']);require(p.stat().st_size==x['size'],'size mismatch');audit=packaged_pe(p,x['sha256'],dict(asar=m['build']['asar'],version=x['version'],schema=x['schema']));rows.append({'name':x['name'],'sha256':digest(p),'architecture':audit})
    phases={'setup-initial':(1,2),'setup-restart':(1,2),'setup-upgrade':(2,3),'setup-rollback':(1,2),'portable-initial':(1,2),'portable-restart':(1,2)}
    require(len(m['snapshots'])==len(phases) and {x['phase'] for x in m['snapshots']}==set(phases),'wrong snapshot set')
    require(len(m['workbooks'])==len(phases) and {x['phase'] for x in m['workbooks']}==set(phases),'wrong workbook set')
    identities={}
    for x in m['snapshots']:
        phase=x['phase'];schema,revision=phases[phase]
        require((x['schema'],x['revision'])==(schema,revision),'unexpected phase revision')
        require(x['name']==phase+'/after.sqlite','unexpected snapshot path')
        kind=phase.split('-')[0];require(identities.setdefault(kind,x['identity'])==x['identity'],'identity changed')
        p=checked(root,x['name'],x['sha256']);audit=sqlite_snapshot(p,x)
        rows.append({'name':x['name'],'sha256':digest(p),'audit':audit})
    require(identities['setup']!=identities['portable'],'profile collision')
    for x in m['workbooks']:
        phase=x['phase'];revision=phases[phase][1]
        basename='final-MAI.xlsx' if phase.endswith('-initial') else ('upgrade-MAI.xlsx' if phase=='setup-upgrade' else 'restart-MAI.xlsx')
        require(x['name']==phase+'/'+basename,'unexpected workbook path')
        p=checked(root,x['name'],x['sha256'])
        xlsx(p,{'sheet':'Mài','id':18001,'updated_at':f'2026-12-14T02:00:0{revision}.000Z','output':190+revision})
        rows.append({'name':x['name'],'sha256':digest(p)})
    return {'status':'PASS','scope':'synthetic raw file integrity and semantic verification; not Office or native UI','files':rows}

def main():
    ap=argparse.ArgumentParser();ap.add_argument('root',type=pathlib.Path);ap.add_argument('manifest',type=pathlib.Path);a=ap.parse_args()
    print(json.dumps(verify(a.root,json.loads(a.manifest.read_text(encoding='utf-8-sig'))),indent=2))
if __name__=='__main__':main()
