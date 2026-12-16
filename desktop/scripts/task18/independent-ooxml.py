"""Independent OOXML reader and arithmetic oracle; no Excel engine or native claim."""
import hashlib, json, pathlib, posixpath, sys, zipfile
import xml.etree.ElementTree as ET
from decimal import Decimal
NS={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
RID='{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'
CONTRACTS={'GC':('AC','AB','AD'), 'MAI':('AI','AH','AJ'), 'DO':('AE','AD','AF'), 'K1':('P','O','Q'), 'K2':('Z','Y','AA'), 'CAN':('K','J','L'), 'EP':('L','K','M'), 'XLBV':('Q','P','R'), 'SX3':('P','N','Q')}
def require(ok,msg):
    if not ok: raise ValueError(msg)
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()
def inspect(p,c):
    require(digest(p)==c['sha256'],'input hash')
    with zipfile.ZipFile(p) as z:
        names=z.namelist()
        require(len(names)==len(set(names)) and z.testzip() is None,'ZIP integrity')
        require(all(not n.startswith('/') and '..' not in n.split('/') and '\\' not in n for n in names),'unsafe ZIP path')
        require(sum(i.file_size for i in z.infolist())<128*1024*1024,'oversize')
        def xml(n): return ET.fromstring(z.read(n))
        w=xml('xl/workbook.xml')
        rel={r.get('Id'):r for r in xml('xl/_rels/workbook.xml.rels')}
        sheets={s.get('name'):s for s in w.findall('m:sheets/m:sheet',NS)}
        require(sheets['_KTC_SYNC'].get('state')=='veryHidden','metadata visibility')
        def cells(name):
            r=rel[sheets[name].get(RID)]
            require(r.get('TargetMode')!='External','external sheet')
            t=r.get('Target')
            p=t.lstrip('/') if t.startswith('/') else posixpath.normpath('xl/'+t)
            result={}
            for cell in xml(p).findall('.//m:c',NS):
                addr=cell.get('r')
                require(addr not in result,'duplicate cell')
                require(cell.get('t')!='e','cached formula error '+addr)
                result[addr]=cell
            return result
        strings=[]
        if 'xl/sharedStrings.xml' in names:
            strings=[''.join(t.text or '' for t in s.findall('.//m:t',NS)) for s in xml('xl/sharedStrings.xml').findall('m:si',NS)]
        def value(cell):
            if cell is None:return None
            v=cell.find('m:v',NS)
            if cell.get('t')=='inlineStr':return ''.join(t.text or '' for t in cell.findall('.//m:t',NS))
            if v is None or v.text is None:return None
            if cell.get('t')=='s':return strings[int(v.text)]
            if cell.get('t') in ('str','b'):return v.text
            return Decimal(v.text)
        data=cells(c['sheet']);meta=cells('_KTC_SYNC')
        require(value(meta['A1'])==c['syncA1'] and value(meta['A3'])==Decimal(c['id']),'metadata identity')
        for name in sheets:cells(name)
        row=str(c['row']);out,plan,ratio=CONTRACTS[c['code']]
        actual=value(data[out+row]);target=value(data[plan+row]);cached=value(data[ratio+row])
        expected=actual/target if target else None
        require(data[ratio+row].find('m:f',NS) is not None,'formula missing')
        require((cached in (None,'') if expected is None else isinstance(cached,Decimal) and abs(cached-expected)<Decimal('0.00000001')),'independent ratio oracle')
        for x in c['checks']:
            v=value(data.get(x['address']));e=x['value']
            require(v in (None,'') if e is None else isinstance(v,Decimal) and abs(v-Decimal(str(e)))<Decimal('0.00000001'),'cell contract '+x['address'])
        return {'code':c['code'],'sha256':c['sha256'],'ratio':str(expected),'scope':'OOXML structure and independent arithmetic; not formula execution'}
def main():
    root=pathlib.Path(sys.argv[1]);m=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
    require(m['synthetic'] is True and len(m['cases'])==9 and {c['code'] for c in m['cases']}==set(CONTRACTS),'fixture inventory')
    for c in m['cases']:print('OF_OOXML_ORACLE_PASS '+json.dumps(inspect(root/c['file'],c)))
if __name__=='__main__':main()
