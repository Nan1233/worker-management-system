"""Independent editable workbook roundtrip; never repairs metadata or claims native Excel."""
import json, pathlib, sys, tempfile, hashlib
import openpyxl
def require(ok,msg):
    if not ok: raise ValueError(msg)
def snapshot(w,c):
    s=w[c['sheet']];m=w['_KTC_SYNC']
    require(m.sheet_state=='veryHidden','metadata visibility')
    require(m['A1'].value==c['syncA1'] and m['A3'].value==c['id'],'metadata identity')
    require(s.cell(c['row'],c['idCol']).value==c['id'],'report identity')
    return (tuple((x.coordinate,x.value) for row in m for x in row if x.value is not None),
            tuple(sorted(str(x) for x in s.merged_cells.ranges)),
            tuple((x['address'],s[x['address']].value,s[x['address']].number_format,s[x['address']].font.bold) for x in c['checks']))
root=pathlib.Path(sys.argv[1])
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
require(manifest['synthetic'] is True and len(manifest['cases'])==9,'synthetic inventory')
with tempfile.TemporaryDirectory() as tmp:
    for c in manifest['cases']:
        p=root/c['file'];q=pathlib.Path(tmp)/c['file']
        require(hashlib.sha256(p.read_bytes()).hexdigest()==c['sha256'],'source hash')
        a=openpyxl.load_workbook(p);before=snapshot(a,c)
        a.save(q);a.close()
        b=openpyxl.load_workbook(q);require(snapshot(b,c)==before,'roundtrip metadata/formula/style mismatch '+c['code']);b.close()
        require(hashlib.sha256(p.read_bytes()).hexdigest()==c['sha256'],'source changed')
        print('OF07_EDITABLE_OOXML_ROUNDTRIP_PASS '+c['code']+' '+hashlib.sha256(q.read_bytes()).hexdigest())
