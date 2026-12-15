"""Cross-module fixture with independently authored byte oracle and external fixture trust."""
import copy,json,os,pathlib,shutil,subprocess,sys,tempfile,unittest
from test_sbom_components import s
v=s.load("verify-standard-sbom");e=s.load("export-cyclonedx")
HERE=pathlib.Path(__file__).resolve().parent
SCHEMAS=os.environ["TASK18_SCHEMA_DIR"]
SOURCE=os.environ["GITHUB_SHA"];RUN=os.environ["GITHUB_RUN_ID"]
def row(data):return [len(data),v.sha(data)]
def commands(root,base,expected,runtime,lock=None):
    inv=s.build(root,SOURCE,RUN,None,npm_lock=lock,runtime_evidence=runtime)
    ib=v.canonical(inv);bb=v.canonical(e.export(inv,ib))
    # Fixture trust hashes deliberately derived from documents under test; the
    # expected byte oracle and external claims are independently supplied.
    # This exercises consistency/completeness, not release authenticity.
    trust=dict(source=SOURCE,run=RUN,inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=expected)
    tp=base/"trust.json";tp.write_bytes(v.canonical(trust))
    rp=base/"runtime.json";rp.write_bytes(v.canonical(runtime))
    options=["--runtime-evidence",str(rp)]
    if lock:
        lp=base/"lock.json";lp.write_bytes(v.canonical(lock));options+=["--npm-lock",str(lp)]
    out=base/"output"
    gen=[sys.executable,str(HERE/"generate-standard-sbom.py"),str(root),str(out),str(tp),SCHEMAS,*options]
    result=subprocess.run(gen,capture_output=True,text=True,timeout=120)
    if result.returncode:raise AssertionError(result.stderr)
    assert (out/"exact-inventory.json").read_bytes()==ib
    assert (out/"sbom.cdx.json").read_bytes()==bb
    verify=[sys.executable,str(HERE/"verify-standard-sbom.py"),str(root),str(out/"exact-inventory.json"),str(out/"sbom.cdx.json"),str(tp),SCHEMAS,*options]
    result=subprocess.run(verify,capture_output=True,text=True,timeout=120)
    if result.returncode:raise AssertionError(result.stderr)
    manifest=json.loads((out/"verification-manifest.json").read_bytes())
    assert manifest==json.loads(result.stdout)
    assert manifest["inventory_sha256"]==v.sha(ib) and manifest["sbom_sha256"]==v.sha(bb)
    assert manifest["source"]==SOURCE and manifest["run"]==RUN
    assert manifest["license_compliance"]=="NOT_ASSESSED" and manifest["distribution_approval"] is False
    actual={(l["layer"],f["path"]):(f["size"],f["sha256"]) for l in inv["layers"] for f in l["files"]}
    wanted={(l,p):tuple(x) for l,rows in expected.items() for p,x in rows.items()}
    assert actual==wanted
    assert len(actual)==sum(len(l["files"]) for l in inv["layers"])
    ids={c["id"] for c in inv["components"]}
    assert len(ids)==len(inv["components"])
    used={f["component"] for l in inv["layers"] for f in l["files"]}
    assert ids-used=={c["id"] for c in inv["components"] if c["kind"]=="embedded-runtime"}
    assert {c["bom-ref"] for c in json.loads(bb)["components"]}==ids
    print("D5_PIPELINE "+json.dumps(dict(**manifest,manifest_sha256=s.pe.sha(out/"verification-manifest.json"),ownership_mismatch=0,duplicates=0,orphans=0,runtime_mismatch=0,cli_exit_code=0)),flush=True)
    # Coordinated omission, with both documents and document hashes updated.
    bad=copy.deepcopy(inv);layer=next(l for l in bad["layers"] if l["layer"]!="bundle")
    victim=layer["files"].pop()
    c=next(c for c in layer["components"] if c["id"]==victim["component"])
    c["file_evidence"]=[x for x in c["file_evidence"] if x["path"]!=victim["path"]]
    if not any(f["component"]==c["id"] for f in layer["files"]):layer["components"].remove(c)
    bad["components"]=s.components.consolidate(bad["layers"])
    bi=v.canonical(bad);bs=v.canonical(e.export(bad,bi))
    (base/"bad-inventory.json").write_bytes(bi);(base/"bad-sbom.json").write_bytes(bs)
    tp.write_bytes(v.canonical(dict(trust,inventory_sha256=v.sha(bi),sbom_sha256=v.sha(bs))))
    badcmd=verify.copy();badcmd[3]=str(base/"bad-inventory.json");badcmd[4]=str(base/"bad-sbom.json")
    fail=subprocess.run(badcmd,capture_output=True,text=True,timeout=120)
    assert fail.returncode!=0 and "actual file inventory mismatch" in fail.stderr
    print("D5_OMISSION "+json.dumps(dict(path=victim["path"],exit_code=fail.returncode)),flush=True)
    return inv
class AsarPipeline(unittest.TestCase):
    def test_cross_module(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=pathlib.Path(tmp).resolve();root=base/"bundle";root.mkdir()
            fixture=pathlib.Path(os.environ["TASK18_PACKAGE_NATIVE"])
            shutil.copyfile(fixture/"app.asar",root/"app.asar");shutil.copytree(fixture/"app.asar.unpacked",root/"app.asar.unpacked")
            expected={"bundle":{"app.asar":row((fixture/"app.asar").read_bytes())},"bundle!/app.asar":{}}
            for f in json.loads((fixture/"oracle.json").read_text(encoding="utf-8")):
                expected["bundle" if f["unpacked"] else "bundle!/app.asar"][("app.asar.unpacked/" if f["unpacked"] else "")+f["path"]]=[f["size"],f["sha256"]]
            for p,data in {"electron/fixture.js":b"// synthetic KTC source","native/unknown.dll":b"unresolved native fixture","app.exe":b"synthetic Electron identity fixture; never executed"}.items():
                target=root/p;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data);expected["bundle"][p]=row(data)
            claim=dict(source=SOURCE,run=RUN,layer="bundle",path="app.exe",sha256=expected["bundle"]["app.exe"][1],method="packaged-main-process.versions",status="verified",versions=dict(electron="45.6.0",chrome="1.2.3.4",node="22.1.0",sqlite="3.4.5"))
            runtime=dict(source=SOURCE,run=RUN,layers={"bundle":{"app.exe":claim}})
            lock={"packages":{"node_modules/@scope/pkg":{"version":"1.0.0"},"node_modules/@scope/pkg/node_modules/child":{"version":"2.0.0"}}}
            inv=commands(root,base,expected,runtime,lock)
            c=next(c for c in inv["components"] if c["name"]=="@scope/pkg")
            self.assertEqual(c["version_status"],"verified");self.assertEqual(len(c["file_evidence"]),3)
            self.assertEqual(sum(f["path"].endswith("native.node") for l in inv["layers"] for f in l["files"]),1)
            self.assertTrue(any(c["kind"]=="first-party" for c in inv["components"]))
            self.assertTrue(any(c["name"]=="unknown.dll" and c["version_status"]=="unresolved" for c in inv["components"]))
            self.assertTrue(any(x.get("runtime_claim")==claim for c in inv["components"] for x in c.get("file_evidence",[])))
class GuiPipeline(unittest.TestCase):
    def test_cross_module(self):
        from test_gui_resource import ResourceTests
        fixture=ResourceTests("test_actual_gui_source");fixture.setUp()
        try:
            fixture.compile(real=True);name=fixture.exe.name;layer=name+"!/payload.zip"
            expected={"bundle":{name:row(fixture.exe.read_bytes())},layer:{p:row(data) for p,data in fixture.files.items()}}
            claim=dict(source=SOURCE,run=RUN,layer=layer,path="runtime/node.exe",sha256=expected[layer]["runtime/node.exe"][1],method="trusted-build-runtime-probe",status="verified",versions={"node":"22.1.0"})
            runtime=dict(source=SOURCE,run=RUN,layers={layer:{"runtime/node.exe":claim}})
            inv=commands(fixture.bundle,fixture.root,expected,runtime)
            self.assertTrue(any(c["name"]=="Node.js" and c["version"]=="22.1.0" for c in inv["components"]))
            self.assertFalse(fixture.marker.exists())
        finally:
            fixture.tearDown();fixture.doCleanups()
