#!/usr/bin/env python3
"""Read-only, resumable OOXML sheet inventory (Python standard library only).

Never stores cell contents, cached values, or raw formulas in output artifacts.
Pass a local directory containing authorized .xlsx files. Do not commit inputs.
"""
from __future__ import annotations
import argparse
import csv
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
COLUMNS = ["workbook", "sheet", "sheet_state", "dimension", "formula_cells",
           "value_cells", "populated_cells", "merged_ranges",
           "data_validation_rules", "named_ranges", "formula_patterns",
           "formula_kinds", "scan_status"]

def save_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as temp:
        json.dump(value, temp, indent=2, ensure_ascii=False)
        temp.flush()
        os.fsync(temp.fileno())
        name = temp.name
    os.replace(name, path)

def scan_sheet(archive, path, book, name, state, named_count):
    # Incremental parse avoids materializing large worksheet XML trees in memory.
    from collections import Counter
    formulas = values = populated = merges = validations = 0
    patterns, kinds = set(), Counter()
    dimension = ""
    with archive.open(path) as source:
        for _, element in ET.iterparse(source, events=("end",)):
            tag = element.tag
            if tag == "{" + MAIN + "}c":
                f = element.find("{" + MAIN + "}f")
                v = element.find("{" + MAIN + "}v")
                inline = element.find("{" + MAIN + "}is")
                if f is not None or v is not None or inline is not None:
                    populated += 1
                if v is not None or inline is not None:
                    values += 1
                if f is not None:
                    formulas += 1
                    kinds[f.get("t") or "normal"] += 1
                    # Formula shape counting is intentionally conservative:
                    # do not export formulas or cells containing business data.
                    if f.text:
                        import re
                        patterns.add(re.sub(r"(?<![A-Za-z0-9_.])\$?[A-Za-z]{1,3}\$?\d+\b",
                                            "CELL", f.text)[:120])
                element.clear()
            elif tag == "{" + MAIN + "}mergeCell":
                merges += 1
                element.clear()
            elif tag == "{" + MAIN + "}dataValidation":
                validations += 1
                element.clear()
            elif tag in ("{" + MAIN + "}row", "{" + MAIN + "}dimension"):
                if tag.endswith("dimension"):
                    dimension = element.get("ref", "")
                element.clear()
    return dict(workbook=book, sheet=name, sheet_state=state, dimension=dimension,
                formula_cells=formulas, value_cells=values, populated_cells=populated,
                merged_ranges=merges, data_validation_rules=validations,
                named_ranges=named_count, formula_patterns=len(patterns),
                formula_kinds=json.dumps(dict(kinds), sort_keys=True),
                scan_status="OK")

def inventory(path, checkpoint_dir):
    checkpoint = checkpoint_dir / (path.name.replace("/", "_") + ".json")
    stat = path.stat()
    existing = {}
    if checkpoint.exists():
        prior = json.loads(checkpoint.read_text(encoding="utf-8"))
        if prior.get("size") == stat.st_size and prior.get("mtime_ns") == stat.st_mtime_ns:
            existing = {row["sheet"]: row for row in prior.get("rows", [])}
            if prior.get("complete"):
                return list(existing.values()), True
    rows = []
    with ZipFile(path) as archive:
        book = ET.fromstring(archive.read("xl/workbook.xml"))
        rels = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        targets = {item.get("Id"): item.get("Target", "") for item in rels}
        defined = book.find("{" + MAIN + "}definedNames")
        count = len(defined) if defined is not None else 0
        sheets = book.find("{" + MAIN + "}sheets")
        if sheets is None:
            raise ValueError("missing workbook sheet inventory")
        for sheet in sheets:
            name = sheet.get("name", "")
            target = targets[sheet.get("{" + REL + "}id")].lstrip("/")
            target = target if target.startswith("xl/") else "xl/" + target
            old = existing.get(name)
            row = (old if old is not None and old.get("scan_status") == "OK"
                   else scan_sheet(archive, target, path.name, name,
                                   sheet.get("state", "visible"), count))
            rows.append(row)
            save_json(checkpoint, dict(size=stat.st_size, mtime_ns=stat.st_mtime_ns,
                                       complete=False, rows=rows))
    save_json(checkpoint, dict(size=stat.st_size, mtime_ns=stat.st_mtime_ns,
                               complete=True, rows=rows))
    return rows, False

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_dir", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("out/ktc-excel"))
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    checkpoints = args.output_dir / ".checkpoints"
    checkpoints.mkdir(exist_ok=True)
    rows, errors = [], []
    for book in sorted(args.input_dir.glob("*.xlsx")):
        if book.name.startswith("~$"):
            continue
        try:
            found, cached = inventory(book, checkpoints)
            rows.extend(found)
            print(f"{book.name}: sheets={len(found)} formulas="
                  f"{sum(x['formula_cells'] for x in found)} checkpoint={cached}", flush=True)
        except Exception as exc:
            errors.append(dict(workbook=book.name, error_type=type(exc).__name__))
    with (args.output_dir / "EXCEL_SHEET_INVENTORY.csv").open(
            "w", encoding="utf-8-sig", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(rows)
    summary = dict(workbooks=len(set(x["workbook"] for x in rows)), sheets=len(rows),
                   formula_cells=sum(x["formula_cells"] for x in rows), errors=errors)
    save_json(args.output_dir / "SUMMARY.json", summary)
    print(json.dumps(summary, ensure_ascii=False))
    if errors:
        raise SystemExit(1)

if __name__ == "__main__":
    main()
