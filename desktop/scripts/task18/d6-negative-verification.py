"""Negative checks on a disposable copy; never publish mutated bytes."""
import copy,json,pathlib,tempfile,shutil,sys,importlib.util,argparse
def load(name):
    spec=importlib.util.spec_from_file_location(name,pathlib.Path(__file__).with_name(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
d=load("d6-same-run-review");v=d.v;s=d.s
def require(ok,msg):
    if not ok:raise ValueError(msg)
def reject(fn,reason):
    try:fn()
    except ValueError as exc:
        require(reason in str(exc),"unexpected negative rejection")
    else:raise ValueError("negative case accepted")
def run(root,stage,schemas,custody,runtime,lock,tool,fixture=False):
    root=pathlib.Path(root).resolve();stage=pathlib.Path(stage).resolve()
    manifest=d.read(stage/"verification-manifest.json");review=d.read(stage/"technical-review.json")
    require(manifest["status"]=="VERIFIED" and manifest["trust_scope"]=="SAME_RUN_TECHNICAL_ONLY","positive review required")
    ib=(stage/"exact-inventory.json").read_bytes();bb=(stage/"sbom.cdx.json").read_bytes()
    expected=d.read(stage/"independent-expected.json")
    trust=dict(source=manifest["source"],run=manifest["run"],inventory_sha256=review["inventory_sha256"],sbom_sha256=review["sbom_sha256"],expected_files=expected)
    require(v.sha(ib)==manifest["inventory_sha256"]==trust["inventory_sha256"] and v.sha(bb)==manifest["sbom_sha256"]==trust["sbom_sha256"],"positive documents changed")
    before=d.binding(root,custody,trust["source"],trust["run"])
    require(v.sha(v.canonical(runtime))==review["runtime_sha256"] and v.sha(v.canonical(lock))==review["lock_sha256"],"positive inputs changed")
    results={}
    def check(where=root,i=ib,b=bb,t=trust,rt=runtime):
        return v.verify(where,i,b,t,schemas,tool,rt,lock)
    def record(name,fn,reason):
        reject(fn,reason);results[name]="REJECTED"
    def mutate(inv):
        i=v.canonical(inv);b=v.canonical(d.e.export(inv,i))
        return i,b,dict(trust,inventory_sha256=v.sha(i),sbom_sha256=v.sha(b))
    inv=v.parse(ib)
    # Root inventory comparison is the first byte gate; use a single
    # disposable copy, never mutate the original or run any copied binary.
    with tempfile.TemporaryDirectory(prefix="d6-negative-") as tmp:
        clone=pathlib.Path(tmp)/"bundle";shutil.copytree(root,clone)
        # Select an ordinary nonempty root member, not an archive, its sidecar,
        # or a runtime anchor. Otherwise archive parsing can reject the mutation
        # before the intended independent root-inventory comparison.
        anchors=set((runtime or {}).get("layers",{}).get("bundle",{}))
        candidates=[p for p,x in before.items() if x[0]>0 and p not in anchors
                    and not any(part.lower().endswith(".asar.unpacked") for part in pathlib.PurePosixPath(p).parts)
                    and pathlib.PurePosixPath(p).suffix.lower() not in {".asar",".exe",".dll",".node",".pyd",".7z",".zip",".msi"}]
        require(candidates,"ordinary root member required for negative byte checks")
        candidate=min(candidates,key=lambda p:(before[p][0],p))
        p=clone/candidate;original=p.read_bytes()
        p.unlink()
        record("missing_file",lambda:check(clone),"trusted expected inventory mismatch")
        p.write_bytes(original)
        extra=clone/"d6-negative-extra.txt";require(not extra.exists(),"fixture extra collision");extra.write_bytes(b"negative")
        record("extra_file",lambda:check(clone),"trusted expected inventory mismatch");extra.unlink()
        p.write_bytes(bytes([original[0]^1])+original[1:])
        record("same_size_tamper",lambda:check(clone),"trusted expected inventory mismatch")
        p.write_bytes(original)
        require(v.enumerate_tree(clone)==before,"negative clone restoration failed")
    record("wrong_document_checksum",lambda:check(t=dict(trust,sbom_sha256="0"*64)),"trusted document checksum mismatch")
    record("missing_trusted_input",lambda:check(t={k:x for k,x in trust.items() if k!="expected_files"}),"invalid trust manifest")
    changed=copy.deepcopy(runtime);changed["source"]="0"*40 if trust["source"]!="0"*40 else "1"*40
    record("wrong_runtime",lambda:check(rt=changed),"runtime provenance mismatch")
    nonroot=[l for l in inv["layers"] if l["layer"]!="bundle"]
    if nonroot:
        bad=copy.deepcopy(inv);bad["layers"]=[l for l in bad["layers"] if l["layer"]!=nonroot[0]["layer"]];bad["components"]=s.components.consolidate(bad["layers"])
        i,b,t=mutate(bad);record("missing_archive_layer",lambda:check(i=i,b=b,t=t),"missing/extra archive layer")
    else:require(fixture,"actual archive layer required")
    bad=copy.deepcopy(inv)
    # Remove an actual file and its evidence from both coordinated documents.
    layer=next(l for l in bad["layers"] if l["layer"]=="bundle")
    f=next(f for f in layer["files"] if f["path"]==candidate)
    c=next(c for c in layer["components"] if c["id"]==f["component"])
    layer["files"].remove(f);c["file_evidence"]=[x for x in c["file_evidence"] if x["path"]!=candidate]
    if not c["file_evidence"]:layer["components"].remove(c)
    bad["components"]=s.components.consolidate(bad["layers"])
    i,b,t=mutate(bad);record("coordinated_omission",lambda:check(i=i,b=b,t=t),"actual file inventory mismatch")
    bad=copy.deepcopy(inv);targets=[c for l in bad["layers"] for c in l["components"] if c["name"]=="7-Zip" and c["kind"]=="runtime"]
    if targets:
        old=targets[0]["id"];new=v.sha(v.canonical([targets[0]["location"],"forged-7-Zip",targets[0]["version"]]))
        for l in bad["layers"]:
            for c in l["components"]:
                if c["id"]==old:c.update(id=new,name="forged-7-Zip")
            for f in l["files"]:
                if f["component"]==old:f["component"]=new
        bad["components"]=s.components.consolidate(bad["layers"])
        i,b,t=mutate(bad);record("wrong_pinned_identity",lambda:check(i=i,b=b,t=t),"pinned identity mismatch")
    else:require(fixture,"actual pinned runtime required")
    require(d.binding(root,custody,trust["source"],trust["run"])==before,"original package changed")
    require(len(results)==7+int(bool(nonroot))+int(bool(targets)) and (fixture or len(results)==9),"negative coverage incomplete")
    return dict(scope="FIXTURE_ONLY" if fixture else "ACTUAL_PACKAGE",cases=results,original_unchanged=True,distribution_approval=False)
if __name__=="__main__":
    p=argparse.ArgumentParser()
    for n in ("root","stage","schemas","custody","runtime","lock"):p.add_argument(n)
    p.add_argument("--tool");a=p.parse_args()
    print("D6_NEGATIVE "+json.dumps(run(a.root,a.stage,a.schemas,d.read(a.custody),d.read(a.runtime),d.read(a.lock),a.tool),sort_keys=True))
