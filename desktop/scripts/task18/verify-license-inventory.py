"""Offline completeness check; not a legal approval or authenticity attestation."""
import hashlib
import json
import pathlib
import re
import sys

REQUIRED = {"7-Zip", "Node.js", "Python", "Electron"}

def require(ok, message):
    if not ok:
        raise ValueError(message)

def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def verify(root, manifest, source, run):
    root = pathlib.Path(root).resolve()
    require(re.fullmatch(r"[0-9a-f]{40}", source) and str(run).isdigit(), "invalid provenance")
    require(manifest["source"] == source and str(manifest["run"]) == str(run), "provenance mismatch")
    rows = manifest["components"]
    names = [row["name"] for row in rows]
    require(len(names) == len(set(names)) and REQUIRED <= set(names), "component inventory incomplete or duplicate")
    seen = set()
    def check(entry):
        name = entry["path"]
        rel = pathlib.PurePosixPath(name)
        require(not rel.is_absolute() and ".." not in rel.parts and "\\" not in name and ":" not in name and rel.as_posix() == name, "unsafe path")
        path = root.joinpath(*rel.parts)
        require(path.is_file() and not any(p.is_symlink() for p in [path, *path.parents] if p != root and root in p.parents), "missing or linked file")
        require(path.resolve().is_relative_to(root), "outside root")
        require(re.fullmatch(r"[0-9a-f]{64}", entry["sha256"]) and digest(path) == entry["sha256"], "checksum mismatch")
        seen.add(name)
    for row in rows:
        require(isinstance(row["version"], str) and row["version"].strip() and row["version"] != "UNKNOWN", "version missing")
        require(row["license"].strip() and row["upstream"].startswith("https://"), "license or upstream missing")
        for key in ("binaries", "notices"):
            require(isinstance(row[key], list) and row[key], "missing " + key)
            for entry in row[key]:
                check(entry)
        if row["name"] == "7-Zip" or row.get("source_required") is True:
            require(row.get("corresponding_source"), "corresponding source missing")
            for entry in row["corresponding_source"]:
                check(entry)
    check(manifest["third_party_notices"])
    actual = set()
    for path in root.rglob("*"):
        require(not path.is_symlink(), "linked inventory entry")
        if path.is_file():
            actual.add(path.relative_to(root).as_posix())
    require(actual == seen, "unaccounted inventory")
    return {"status": "STRUCTURAL_PASS", "files": len(seen), "components": len(rows)}

if __name__ == "__main__":
    root, manifest, source, run = sys.argv[1:]
    print(json.dumps(verify(root, json.loads(pathlib.Path(manifest).read_text(encoding="utf-8")), source, run)))
