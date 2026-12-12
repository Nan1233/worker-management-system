#!/usr/bin/env python3
"""Tests for the offline Excel sheet inventory. Uses synthetic workbook XML only."""
import csv
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

MODULE = Path(__file__).resolve().with_name("ktcExcelSheetInventory.py")
spec = importlib.util.spec_from_file_location("ktc_inventory", MODULE)
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)

WORKBOOK = """<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
 <sheets><sheet name="TT MÀI" sheetId="1" r:id="rId1"/></sheets>
 <definedNames><definedName name="TEST_RANGE">Sheet1!A1:B2</definedName></definedNames>
</workbook>"""
RELS = """<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"
 Target="worksheets/sheet1.xml"/>
</Relationships>"""
SHEET = """<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:C2"/>
<sheetData>
  <row r="1"><c r="A1" t="inlineStr"><is><t>CONFIDENTIAL_EMPLOYEE</t></is></c>
  <c r="B1"><f>A2*2</f><v>10</v></c></row>
  <row r="2"><c r="A2"><v>5</v></c>
  <c r="B2"><f t="shared" si="0"/><v>15</v></c></row>
</sheetData>
<mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells>
<dataValidations count="1"><dataValidation type="list" sqref="C2"><formula1>"A,B"</formula1></dataValidation></dataValidations>
</worksheet>"""

class InventoryTests(unittest.TestCase):
    def test_counts_cache_and_no_cell_values_written(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            book = base / "synthetic.xlsx"
            with ZipFile(book, "w") as zipfile:
                zipfile.writestr("xl/workbook.xml", WORKBOOK)
                zipfile.writestr("xl/_rels/workbook.xml.rels", RELS)
                zipfile.writestr("xl/worksheets/sheet1.xml", SHEET)
            ck = base / "checkpoints"
            ck.mkdir()
            first, cached = inventory.inventory(book, ck)
            self.assertFalse(cached)
            self.assertEqual(len(first), 1)
            row = first[0]
            self.assertEqual(row["sheet"], "TT MÀI")
            self.assertEqual(row["formula_cells"], 2)
            self.assertEqual(row["populated_cells"], 4)
            self.assertEqual(row["merged_ranges"], 1)
            self.assertEqual(row["data_validation_rules"], 1)
            self.assertEqual(row["named_ranges"], 1)
            second, cached = inventory.inventory(book, ck)
            self.assertTrue(cached)
            self.assertEqual(first, second)
            output = "\n".join(p.read_text(encoding="utf-8") for p in ck.glob("*.json"))
            self.assertNotIn("CONFIDENTIAL_EMPLOYEE", output)
            self.assertNotIn("A2*2", output)
            self.assertNotIn("TEST_RANGE", output)

    def test_incomplete_checkpoint_resumes(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            book = base / "synthetic.xlsx"
            with ZipFile(book, "w") as zipfile:
                zipfile.writestr("xl/workbook.xml", WORKBOOK)
                zipfile.writestr("xl/_rels/workbook.xml.rels", RELS)
                zipfile.writestr("xl/worksheets/sheet1.xml", SHEET)
            ck = base / "checkpoints"
            ck.mkdir()
            rows, _ = inventory.inventory(book, ck)
            file = next(ck.glob("*.json"))
            data = json.loads(file.read_text(encoding="utf-8"))
            data["complete"] = False
            file.write_text(json.dumps(data), encoding="utf-8")
            resumed, cached = inventory.inventory(book, ck)
            self.assertFalse(cached)
            self.assertEqual(rows, resumed)
            self.assertTrue(json.loads(file.read_text(encoding="utf-8"))["complete"])

if __name__ == "__main__":
    unittest.main()
