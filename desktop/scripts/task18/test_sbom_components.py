import importlib.util,json,pathlib,tempfile,unittest,subprocess,os,copy
spec=importlib.util.spec_from_file_location("sbom",pathlib.Path(__file__).with_name("package-sbom.py"))
s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s)
class MappingTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.root=pathlib.Path(t.name).resolve()
    def write(self,p,b):
        f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(b)
    def pkg(self,p,n,v):
        self.write(p+"/package.json",json.dumps(dict(name=n,version=v)).encode())
        self.write(p+"/index.js",b"x")
    def classify(self,layer="bundle",**kw):
        return s.components.classify(self.root,s.scan(self.root),layer,source="a"*40,run="1",**kw)
    def test_generator_and_versions(self):
        self.pkg("node_modules/a","a","1.0.0")
        self.pkg("node_modules/a/node_modules/a","a","2.0.0")
        self.pkg("node_modules/@scope/b","@scope/b","3.0.0")
        m=s.build(self.root,"a"*40,1,None)
        self.assertEqual({(c["name"],c["version"]) for c in m["layers"][0]["components"]},{("a","1.0.0"),("a","2.0.0"),("@scope/b","3.0.0")})
        self.assertTrue(all(c["version_status"]=="metadata-only" for c in m["layers"][0]["components"]))
    @unittest.skipUnless(os.environ.get("TASK18_NPM_COLLECTOR_PROBE")=="1","explicit production collector probe")
    def test_real_production_collector_layout(self):
        # Public dependency manifests only; no application build, no binaries executed.
        desktop=pathlib.Path(__file__).resolve().parents[2]
        c=s.load("d6-collect-inputs");d=s.load("d6-same-run-review");v=d.v
        lock=json.loads((desktop/"package-lock.json").read_text())
        layout=c.production_layout(desktop,lock)
        mismatches=[]
        for dest,row in layout.items():
            old=lock["packages"].get(dest)
            if old is not None and (row["version"]!=old.get("version") or row["name"]!=old.get("name",dest.rsplit("node_modules/",1)[1])):
                mismatches.append(dest)
            self.pkg("resources/app/"+dest,row["name"],row["version"])
        self.assertEqual(set(mismatches),{"node_modules/@types/node","node_modules/balanced-match","node_modules/brace-expansion","node_modules/semver"})
        with self.assertRaisesRegex(ValueError,"npm lock version/name mismatch"):
            self.classify(lock=lock)
        rows=v.enumerate_tree(self.root)
        docs={p:json.loads((self.root/p).read_text()) for p in rows if p.endswith("/package.json")}
        bound=c.bind_production_layer(layout,rows,docs)
        lock["ktc_production_layout"]=dict(source="a"*40,run="1",layers={"bundle":bound})
        runtime=dict(source="a"*40,run="1",layers={})
        custody=dict(source="a"*40,run="1",scope="same-run-build-custody",expected_root=rows)
        with tempfile.TemporaryDirectory() as tmp:
            stage=pathlib.Path(tmp)/"stage"
            schemas=os.environ["TASK18_SCHEMA_DIR"]
            d.prepare(self.root,stage,"a"*40,"1",None,schemas,custody,runtime,lock)
            review=d.review(self.root,stage,None,schemas,custody,runtime,lock)
            self.assertEqual(review["status"],"VERIFIED")
            inv=d.read(stage/"exact-inventory.json")
            for dest in mismatches:
                folder="resources/app/"+dest
                owner=next(x for x in inv["components"] if x["location"]=="bundle!/"+folder)
                self.assertEqual(owner["evidence"]["lock_path"],layout[dest]["origin"])
                self.assertEqual(owner["evidence"]["production_destination"],folder)
                self.assertEqual(owner["version_status"],"verified")
            ib=(stage/"exact-inventory.json").read_bytes();bb=(stage/"sbom.cdx.json").read_bytes()
            trust=dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files={"bundle":rows})
            target="resources/app/node_modules/semver"
            for mode in ("wrong_lock","wrong_origin","wrong_destination","wrong_version"):
                bad=copy.deepcopy(lock);mapping=bad["ktc_production_layout"]["layers"]["bundle"]
                if mode=="wrong_lock":bad["packages"][mapping[target]["origin"]]["version"]="0.0.0"
                elif mode=="wrong_origin":mapping[target]["origin"]="node_modules/semver"
                elif mode=="wrong_destination":mapping[target+"-fake"]=mapping.pop(target)
                else:mapping[target]["version"]="0.0.0"
                with self.assertRaises(ValueError):self.classify(lock=bad)
                with self.assertRaises(ValueError):v.verify(self.root,ib,bb,trust,schemas,None,runtime,bad)
            result=s.load("d6-negative-verification").run(self.root,stage,schemas,custody,runtime,lock,None,fixture=True)
            self.assertEqual(len(result["cases"]),7)
            self.assertTrue(result["original_unchanged"])
            inputs=pathlib.Path(tmp)/"inputs";inputs.mkdir()
            d.write(inputs/"runtime.json",runtime);d.write(inputs/"npm-lock.json",lock)
            final=s.load("final-delivery-evidence").assemble(self.root,stage,inputs,schemas,None,pathlib.Path(tmp)/"final")
            self.assertEqual(final["payload"],rows)
            self.assertFalse(final["distribution_approval"])
        print("D6_NPM_COLLECTOR_FIXED count=4 PREPARE REVIEW NEGATIVE_7 FINAL_EVIDENCE PASS tamper_rejected=4")
    def test_lock_mismatch(self):
        self.pkg("node_modules/a","a","1")
        with self.assertRaisesRegex(ValueError,"lock version"):self.classify(lock={"packages":{"node_modules/a":{"version":"2"}}})
    def test_dev_shipped(self):
        self.pkg("node_modules/a","a","1")
        c=self.classify(lock={"packages":{"node_modules/a":{"version":"1","dev":True},"node_modules/absent":{"version":"1"}}})["components"]
        self.assertEqual(len(c),1);self.assertTrue(c[0]["evidence"]["packaging_anomaly"])
    def test_alias(self):
        self.pkg("node_modules/a","real","1")
        self.assertEqual(self.classify(lock={"packages":{"node_modules/a":{"version":"1","name":"real"}}})["components"][0]["name"],"real")
    def test_unpacked_owner(self):
        self.pkg("node_modules/a","a","1")
        packed=self.classify("bundle!/app.asar")
        with tempfile.TemporaryDirectory() as d:
            base=pathlib.Path(d).resolve();p=base/"app.asar.unpacked/node_modules/a/native.node";p.parent.mkdir(parents=True);p.write_bytes(b"native")
            physical=s.components.classify(base,s.scan(base),"bundle")
            s.components.bind_unpacked(physical,packed,"app.asar",["node_modules/a/native.node"])
            self.assertEqual(physical["files"][0]["component"],packed["components"][0]["id"])
            self.assertEqual(len(physical["files"]),1)
    def test_provenance(self):
        with self.assertRaisesRegex(ValueError,"provenance"):s.build(self.root,"a"*40,1,None,runtime_evidence={"source":"b"*40,"run":"1","layers":{}})
    def test_unknown_layer(self):
        with self.assertRaisesRegex(ValueError,"unused"):s.build(self.root,"a"*40,1,None,runtime_evidence={"source":"a"*40,"run":"1","layers":{"missing":{}}})
    def test_electron(self):
        self.write("app.exe",b"exe");self.write("resources.pak",b"pak")
        h=s.pe.sha(self.root/"app.exe")
        claim={"source":"a"*40,"run":"1","layer":"bundle","path":"app.exe","method":"packaged-main-process.versions","status":"verified","sha256":h,"versions":{"electron":"45.6.0","chrome":"1.0.0.0","node":"2.0.0","sqlite":"3.0.0"}}
        m=s.build(self.root,"a"*40,1,None,runtime_evidence={"source":"a"*40,"run":"1","layers":{"bundle":{"app.exe":claim}}})
        c=m["layers"][0]["components"]
        self.assertEqual({x["name"]:x["version"] for x in c},{"Electron":"45.6.0","Chromium":"1.0.0.0","Node.js (Electron)":"2.0.0","SQLite":"3.0.0"})
        self.assertEqual(len(next(x for x in c if x["name"]=="Electron")["file_evidence"]),2)
    def test_bad_hash(self):
        self.write("runtime/node.exe",b"node")
        with self.assertRaisesRegex(ValueError,"hash mismatch"):self.classify("gui!/payload.zip",evidence={"runtime/node.exe":{"source":"a"*40,"run":"1","layer":"gui!/payload.zip","path":"runtime/node.exe","method":"trusted-build-runtime-probe","status":"verified","sha256":"0"*64,"versions":{"node":"22.0.0"}}})
    def test_gui_runtime(self):
        self.write("runtime/node.exe",b"node");self.write("runtime/python.exe",b"py");self.write("runtime/Lib/a.py",b"pass")
        e={p:{"source":"a"*40,"run":"1","layer":"gui!/payload.zip","path":p,"method":"trusted-build-runtime-probe","status":"verified","sha256":s.pe.sha(self.root/p),"versions":{k:v}} for p,k,v in [("runtime/node.exe","node","22.0.0"),("runtime/python.exe","python","3.12.0")]}
        c=self.classify("gui!/payload.zip",evidence=e)["components"]
        self.assertEqual({x["name"]:x["version"] for x in c},{"Python":"3.12.0","Node.js":"22.0.0"})
    def test_seven_tamper(self):
        self.write("runtime/7z.exe",b"not pinned")
        with self.assertRaisesRegex(ValueError,"7-Zip digest"):self.classify("gui!/payload.zip")
    def test_unknown_native(self):
        self.write("electron/a.dll",b"native");self.write("electron/main.cjs",b"code")
        c=self.classify()["components"]
        self.assertEqual({x["kind"] for x in c},{"first-party","unresolved-file"})
    def test_installer(self):
        self.write("$PLUGINSDIR/a.dll",b"plugin");self.write("app-64.7z",b"archive")
        self.assertTrue(all(c["kind"]=="installer-component" for c in self.classify()["components"]))
    def test_missing_owner(self):
        self.write("x",b"x");m=self.classify();m["files"][0]["component"]="bad"
        with self.assertRaisesRegex(ValueError,"without component"):s.components.validate(m)
    def test_duplicate(self):
        self.write("x",b"x");m=self.classify();m["components"]*=2
        with self.assertRaisesRegex(ValueError,"duplicate component"):s.components.validate(m)
    def test_no_evidence(self):
        self.write("x",b"x");m=self.classify();m["components"][0]["evidence"]={}
        with self.assertRaisesRegex(ValueError,"without evidence"):s.components.validate(m)
if __name__=="__main__":unittest.main()
