import importlib.util
import json
import pathlib
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET

spec = importlib.util.spec_from_file_location('delivery', pathlib.Path(__file__).with_name('verify-delivery.py'))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
EXPECTED = dict(sheet='Mài', id=18001, updated_at='2026-12-14T02:00:02.000Z', output=192)

class DeliveryXLSX(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.p = pathlib.Path(tmp.name) / 'fixture.xlsx'

    def fixture(self, *, state='veryHidden', metadata=True, report_id=18001,
                version=EXPECTED['updated_at'], output=192, visible_output=192,
                duplicate=False, extra=False, duplicate_cell=False, index=50):
        book = ET.Element('workbook', xmlns=NS)
        sheets = ET.SubElement(book, 'sheets')
        ET.SubElement(sheets, 'sheet', name='Mài', attrib={'{'+REL+'}id':'r1'})
        if metadata:
            ET.SubElement(sheets, 'sheet', name='_KTC_SYNC', state=state, attrib={'{'+REL+'}id':'r2'})
        rels = ET.Element('Relationships', xmlns=PKG)
        for i in (1, 2):
            ET.SubElement(rels, 'Relationship', Id=f'r{i}', Target=f'worksheets/sheet{i}.xml')
        def sheet(cells):
            root = ET.Element('worksheet', xmlns=NS)
            data = ET.SubElement(root, 'sheetData')
            for address, value in cells:
                row = ET.SubElement(data, 'row')
                c = ET.SubElement(row, 'c', r=address)
                if isinstance(value, str):
                    c.set('t', 'inlineStr')
                    ET.SubElement(ET.SubElement(c, 'is'), 't').text = value
                else:
                    ET.SubElement(c, 'v').text = str(value)
            return root
        cfg = dict(sheetName='Mài', columns=[dict(key='id', index=index), dict(key='ok', index=39)])
        meta = [('A1', json.dumps(cfg)), ('A3', report_id), ('B3', version), ('D3', json.dumps(dict(tt_ok=output)))]
        data = [('AX3', 18001), ('AM3', visible_output)]
        if duplicate: data.append(('AX4', 18001))
        if extra: data.append(('AX4', 18002))
        if duplicate_cell: data.append(('AX3', 18001))
        with zipfile.ZipFile(self.p, 'w') as z:
            for name, root in [('xl/workbook.xml', book), ('xl/_rels/workbook.xml.rels', rels), ('xl/worksheets/sheet1.xml', sheet(data)), ('xl/worksheets/sheet2.xml', sheet(meta))]:
                z.writestr(name, ET.tostring(root, encoding='utf-8'))

    def test_valid(self):
        self.fixture()
        v.xlsx(self.p, EXPECTED)

    def test_corrupt_zip(self):
        self.p.write_bytes(b'not a zip')
        with self.assertRaises(zipfile.BadZipFile): v.xlsx(self.p, EXPECTED)

    def test_missing_metadata(self):
        self.fixture(metadata=False)
        with self.assertRaisesRegex(ValueError, 'veryHidden'): v.xlsx(self.p, EXPECTED)

    def test_visible_metadata(self):
        self.fixture(state='visible')
        with self.assertRaisesRegex(ValueError, 'veryHidden'): v.xlsx(self.p, EXPECTED)

    def test_wrong_id(self):
        self.fixture(report_id=18002)
        with self.assertRaisesRegex(ValueError, 'identity'): v.xlsx(self.p, EXPECTED)

    def test_duplicate_id(self):
        self.fixture(duplicate=True)
        with self.assertRaisesRegex(ValueError, 'report count'): v.xlsx(self.p, EXPECTED)

    def test_wrong_version(self):
        self.fixture(version='stale')
        with self.assertRaisesRegex(ValueError, 'version'): v.xlsx(self.p, EXPECTED)

    def test_wrong_metadata_output(self):
        self.fixture(output=191)
        with self.assertRaisesRegex(ValueError, 'metadata output'): v.xlsx(self.p, EXPECTED)

    def test_wrong_visible_output(self):
        self.fixture(visible_output=191)
        with self.assertRaisesRegex(ValueError, 'visible output'): v.xlsx(self.p, EXPECTED)

    def test_extra_report(self):
        self.fixture(extra=True)
        with self.assertRaisesRegex(ValueError, 'report count'): v.xlsx(self.p, EXPECTED)

    def test_duplicate_cell(self):
        self.fixture(duplicate_cell=True)
        with self.assertRaisesRegex(ValueError, 'duplicate cell'): v.xlsx(self.p, EXPECTED)

if __name__ == '__main__':
    unittest.main()
