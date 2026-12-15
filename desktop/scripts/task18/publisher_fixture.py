"""Synthetic transport fixture only; never an actual verification grant."""
import json,pathlib,hashlib
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def rows(root):
    return {p.relative_to(root).as_posix():[p.stat().st_size,sha(p)] for p in sorted(root.rglob("*")) if p.is_file()}
def add(root,review,source,run):
    payload=rows(root)
    evidence=root/"final-evidence";evidence.mkdir()
    for name in ("exact-inventory.json","sbom.cdx.json","verification-manifest.json","technical-review.json","independent-expected.json","notices/notice-inventory.json","notices/THIRD_PARTY_NOTICES.txt"):
        p=evidence/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_text("synthetic transport fixture")
    record=dict(source=source,run=str(run),scope="TECHNICAL_ONLY",payload=payload,evidence=rows(evidence),license_compliance="NOT_ASSESSED",distribution_approval=False)
    m=evidence/"delivery-evidence.json";m.write_text(json.dumps(record))
    review.update(source=source,run=run,dependency_license_review=True,reviewed_delivery_evidence_sha256=sha(m))
    return sorted(rows(root))
