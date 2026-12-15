"""Validate requirement evidence coverage without granting acceptance or authenticity."""
import argparse,json,pathlib,hashlib,re
REQUIRED=("D6","D7","E","F","G","H",*(f"OF-{i:02}" for i in range(1,11)))
def digest(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def check(root,record,source,package):
    root=pathlib.Path(root).resolve()
    if not re.fullmatch("[a-f0-9]{40}",source) or not re.fullmatch("[a-f0-9]{64}",package):raise ValueError("invalid expected identity")
    if record.get("source")!=source or record.get("package_sha256")!=package:raise ValueError("stale source or wrong package")
    rows=record["requirements"]
    ids=[r["id"] for r in rows]
    if len(ids)!=len(set(ids)) or set(ids)!=set(REQUIRED):raise ValueError("missing or duplicate requirements")
    pending=[]
    for row in rows:
        if row.get("status")!="PASS":
            pending.append(row["id"]);continue
        if row.get("source")!=source or row.get("package_sha256")!=package:raise ValueError("stale requirement identity")
        evidence=row.get("evidence")
        if not isinstance(evidence,list) or not evidence:raise ValueError("missing mandatory evidence")
        for e in evidence:
            rel=pathlib.PurePosixPath(e["path"])
            if rel.is_absolute() or not rel.parts or ".." in rel.parts or "\\" in e["path"] or ":" in e["path"]:raise ValueError("unsafe evidence path")
            p=root.joinpath(*rel.parts)
            if not p.is_file() or not p.resolve().is_relative_to(root) or any(x.is_symlink() for x in (p,*p.parents) if x!=root and root in x.parents) or digest(p)!=e["sha256"]:raise ValueError("evidence checksum mismatch")
    return dict(status="OPEN" if pending else "EVIDENCE_INDEX_COMPLETE_REVIEW_REQUIRED",pending=pending,source=source,package_sha256=package,official_acceptance=False)
if __name__=="__main__":
    p=argparse.ArgumentParser()
    for k in ("root","record","source","package"):p.add_argument(k)
    a=p.parse_args();result=check(a.root,json.loads(pathlib.Path(a.record).read_text(encoding="utf-8-sig")),a.source,a.package);print(json.dumps(result));raise SystemExit(2 if result["pending"] else 0)
