import importlib.util,json,pathlib,tempfile,unittest,os,shutil,sys,time
from test_sbom_components import s
collector=s.load("collect-runtime-evidence")
class CompletionTests(unittest.TestCase):
    def test_real_package_native(self):
        fixture=pathlib.Path(os.environ["TASK18_PACKAGE_NATIVE"])
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve()
            shutil.copyfile(fixture/"app.asar",root/"app.asar")
            shutil.copytree(fixture/"app.asar.unpacked",root/"app.asar.unpacked")
            result=s.build(root,"a"*40,1,None)
            rows=[(l["layer"],f) for l in result["layers"] for f in l["files"]]
            oracle=json.loads((fixture/"oracle.json").read_text())
            expected={("bundle" if f["unpacked"] else "bundle!/app.asar",("app.asar.unpacked/" if f["unpacked"] else "")+f["path"]):(f["size"],f["sha256"]) for f in oracle}
            actual={(l,f["path"]):(f["size"],f["sha256"]) for l,f in rows if f["path"]!="app.asar"}
            self.assertEqual(actual,expected)
            native=[f for l,f in rows if f["path"].endswith("native.node")]
            self.assertEqual(len(native),1)
            packed=next(f for l,f in rows if f["path"]=="node_modules/@scope/pkg/package.json")
            self.assertEqual(native[0]["component"],packed["component"])
            c=next(c for c in result["components"] if c["id"]==packed["component"])
            self.assertEqual(len(c["file_evidence"]),3)
            self.assertEqual(len({(e["layer"],e["path"]) for e in c["file_evidence"]}),3)
            self.assertEqual({f["component"] for l,f in rows},{c["id"] for c in result["components"]})
            self.assertEqual(len(result["components"]),len({c["id"] for c in result["components"]}))
            print("D3_ORACLE "+json.dumps(dict(component=c["id"],ownership_mismatch=0,duplicate_files=0,orphans=0,consolidation_mismatch=0,files=len(actual))))
            result["layers"][0]["components"][next(i for i,c in enumerate(result["layers"][0]["components"]) if c["id"]==packed["component"])]["name"]="conflict"
            with self.assertRaisesRegex(ValueError,"metadata conflict"):s.components.consolidate(result["layers"])
    def test_runtime_actual(self):
        for binary,kind in [(shutil.which("node"),"node"),(sys.executable,"python")]:
            path=pathlib.Path(binary).resolve()
            claim=collector.collect(path,s.pe.sha(path),kind,"a"*40,1,"bundle",path.name)
            self.assertEqual(claim["status"],"verified")
            self.assertEqual(claim["sha256"],s.pe.sha(path))
            print("D3_RUNTIME "+json.dumps(claim))
            with self.assertRaisesRegex(ValueError,"checksum"):collector.collect(path,"0"*64,kind,"a"*40,1,"bundle",path.name)
    def test_electron_contract(self):
        identity=dict(source="a"*40,run="1",exeSha256="b"*64,packaged=True,method="packaged-main-process.versions",runtimeVersions=dict(electron="45.6.0",chrome="1.2.3.4",node="2.3.4",sqlite="3.4.5"))
        c=collector.electron_identity(identity,"b"*64,"a"*40,1,"bundle","app.exe")
        self.assertEqual(c["versions"],identity["runtimeVersions"])
        with self.assertRaisesRegex(ValueError,"provenance"):collector.electron_identity(identity,"b"*64,"c"*40,1,"bundle","app.exe")
    def test_large_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp)
            rows=[dict(path="unknown/%d.bin"%i,size=1,sha256="a"*64) for i in range(12000)]
            start=time.monotonic()
            layer=s.components.classify(root,rows,"bundle")
            combined=s.components.consolidate([layer])
            self.assertEqual(len(combined),12000)
            self.assertLess(time.monotonic()-start,15)
    def test_seven_all_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp)
            lock=s.components.read(s.components.HERE/"sevenzip-lock.json")
            rows=[dict(path=p,size=1,sha256=h) for p,h in [
                ("runtime/7z.exe",lock["files"]["7z.exe"]),("runtime/7z.dll",lock["files"]["7z.dll"]),
                ("runtime/License.txt",lock["files"]["License.txt"]),("licenses/7-Zip/binary-License.txt",lock["files"]["License.txt"]),
                ("licenses/7-Zip/source-License.txt",lock["source_license_sha256"]),("licenses/7-Zip/"+lock["source"]["name"],lock["source"]["sha256"])]]
            layer=s.components.classify(root,rows,"gui!/payload.zip")
            c=s.components.consolidate([layer])
            self.assertEqual({e["path"]:e["sha256"] for x in c for e in x["file_evidence"]},{f["path"]:f["sha256"] for f in rows})
            self.assertEqual(len(c),2)

    def test_unpacked_runtime_evidence_survives_rebind(self):
        import shutil,json,os
        fixture=pathlib.Path(os.environ["TASK18_PACKAGE_NATIVE"])
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve()
            shutil.copyfile(fixture/"app.asar",root/"app.asar")
            shutil.copytree(fixture/"app.asar.unpacked",root/"app.asar.unpacked")
            p="app.asar.unpacked/node_modules/@scope/pkg/native.node"
            claim=dict(source="a"*40,run="1",layer="bundle",path=p,sha256=s.pe.sha(root/p),versions={},method="windows-pe-file-version",status="unresolved",reason="synthetic non-PE fixture",upstream_verified=False)
            inv=s.build(root,"a"*40,1,None,runtime_evidence=dict(source="a"*40,run="1",layers={"bundle":{p:claim}}))
            matches=[x for c in inv["components"] for x in c["file_evidence"] if x["path"]==p]
            self.assertEqual(len(matches),1);self.assertEqual(matches[0]["runtime_claim"],claim)

if __name__=="__main__":unittest.main()
