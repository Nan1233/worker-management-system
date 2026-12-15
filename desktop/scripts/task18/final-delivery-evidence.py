"""Bind verified payload and detached evidence; no distribution authorization."""
import importlib.util,pathlib,json,argparse,tempfile,shutil,re
HERE=pathlib.Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
n=load("third-party-notices");v=n.v
def require(ok,msg):
    if not ok:raise ValueError(msg)
def read(p):return v.parse(p.read_bytes())
def verify_notices(root,stage,inputs,schemas,tool,notice_dir):
    ib=(stage/"exact-inventory.json").read_bytes();bb=(stage/"sbom.cdx.json").read_bytes()
    m=read(stage/"verification-manifest.json");review=read(stage/"technical-review.json")
    require(m["status"]=="VERIFIED" and m["trust_scope"]=="SAME_RUN_TECHNICAL_ONLY","positive verification missing")
    trust=dict(source=m["source"],run=m["run"],inventory_sha256=m["inventory_sha256"],sbom_sha256=m["sbom_sha256"],expected_files=read(stage/"independent-expected.json"))
    require(review["inventory_sha256"]==v.sha(ib)==trust["inventory_sha256"] and review["sbom_sha256"]==v.sha(bb)==trust["sbom_sha256"],"document binding mismatch")
    runtime=read(inputs/"runtime.json");lock=read(inputs/"npm-lock.json")
    require(v.sha(v.canonical(runtime))==review["runtime_sha256"] and v.sha(v.canonical(lock))==review["lock_sha256"],"external input mismatch")
    report,texts=n.collect(root,ib,bb,trust,schemas,tool,runtime,lock)
    if notice_dir.exists():
        require((notice_dir/"notice-inventory.json").read_bytes()==v.canonical(report),"notice inventory mismatch")
        require((notice_dir/"THIRD_PARTY_NOTICES.txt").read_bytes()==n.render(report,texts),"notice text mismatch")
    else:
        notice_dir.mkdir()
        (notice_dir/"notice-inventory.json").write_bytes(v.canonical(report))
        (notice_dir/"THIRD_PARTY_NOTICES.txt").write_bytes(n.render(report,texts))
    return report,trust
def assemble(root,stage,inputs,schemas,tool,out):
    root,stage,inputs,out=map(lambda p:pathlib.Path(p).resolve(),(root,stage,inputs,out))
    require(not out.exists() and not out.is_relative_to(root) and not out.is_relative_to(stage),"unsafe evidence output")
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        dest=pathlib.Path(tmp)/"evidence";dest.mkdir()
        report,trust=verify_notices(root,stage,inputs,schemas,tool,dest/"notices")
        for name in ("exact-inventory.json","sbom.cdx.json","verification-manifest.json","technical-review.json","independent-expected.json"):
            shutil.copyfile(stage/name,dest/name)
        verify_notices(root,stage,inputs,schemas,tool,dest/"notices")
        payload=v.enumerate_tree(root)
        require(payload=={p:tuple(row) for p,row in trust["expected_files"]["bundle"].items()},"payload changed")
        record=dict(source=trust["source"],run=trust["run"],scope="TECHNICAL_ONLY",payload=payload,evidence=v.enumerate_tree(dest),license_compliance="NOT_ASSESSED",distribution_approval=False)
        (dest/"delivery-evidence.json").write_bytes(v.canonical(record))
        dest.rename(out)
    return record
def admission(bundle,review):
    # This gate supplements, never substitutes for existing channel/rights checks.
    bundle=pathlib.Path(bundle)
    evidence=bundle/"final-evidence"
    manifest=evidence/"delivery-evidence.json"
    require(manifest.is_file(),"mandatory final evidence missing")
    require(review.get("reviewed_delivery_evidence_sha256")==v.sha(manifest.read_bytes()),"final evidence not independently approved")
    record=read(manifest)
    require(record["scope"]=="TECHNICAL_ONLY" and record["distribution_approval"] is False,"invalid technical scope")
    require(review.get("dependency_license_review") is True,"license review missing")
    require(record["source"]==review.get("source") and str(record["run"])==str(review.get("run")),"review provenance mismatch")
    actual=v.enumerate_tree(bundle)
    expected={p:tuple(row) for p,row in record["payload"].items()}
    require(not any(p.startswith("final-evidence/") for p in expected),"circular payload")
    expected.update({"final-evidence/"+p:tuple(row) for p,row in record["evidence"].items()})
    expected["final-evidence/delivery-evidence.json"]=(manifest.stat().st_size,v.sha(manifest.read_bytes()))
    require(actual==expected,"final delivery bytes mismatch")
    for p in ("exact-inventory.json","sbom.cdx.json","verification-manifest.json","notices/notice-inventory.json","notices/THIRD_PARTY_NOTICES.txt"):
        require("final-evidence/"+p in expected,"mandatory evidence missing")
    return record
if __name__=="__main__":
    p=argparse.ArgumentParser()
    for k in ("root","stage","inputs","schemas","tool","out"):p.add_argument(k)
    a=p.parse_args();result=assemble(**vars(a))
    print(json.dumps(dict(status="TECHNICAL_ONLY",source=result["source"],run=result["run"],distribution_approval=False)))
