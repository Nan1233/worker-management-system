import importlib.util,json,pathlib,tempfile,unittest,subprocess,os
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
        script=r"""
const fs=require('fs'),path=require('path');
const root=process.cwd(),lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
const builder=JSON.parse(fs.readFileSync('node_modules/app-builder-lib/package.json','utf8'));
if(builder.version!==lock.packages['node_modules/app-builder-lib'].version)throw Error('collector pin mismatch');
const {NpmNodeModulesCollector}=require('./node_modules/app-builder-lib/out/node-module-collector/npmNodeModulesCollector');
const {TmpDir}=require('temp-file');
(async()=>{const temp=new TmpDir();try{
 const collector=new NpmNodeModulesCollector(root,temp);
 const result=await collector.getNodeModules({packageName:lock.packages[''].name,archFilter:{cpu:'x64',os:process.platform==='win32'?'win32':'linux'}});
 const modules=Array.isArray(result)?result:result.nodeModules;
 if(!Array.isArray(modules)||!modules.length)throw Error('collector returned no modules');
 const rows=[];
 function visit(items,parent){for(const m of items){if(m.excluded)continue;const dest=parent+'node_modules/'+m.name;
 const origin=path.relative(root,m.dir).split(path.sep).join('/');
 const doc=JSON.parse(fs.readFileSync(path.join(m.dir,'package.json'),'utf8'));
 if(!lock.packages[origin])throw Error('collector origin not in lock');
 rows.push({dest,origin,name:doc.name,version:doc.version});
 visit(m.dependencies||[],dest+'/');}}
 visit(modules,'');fs.writeFileSync(process.argv[1],JSON.stringify(rows));
 }finally{await temp.cleanup()}})().catch(e=>{console.error(e);process.exitCode=1});
"""
        output=self.root/"collector.json"
        result=subprocess.run(["node","-e",script,str(output)],cwd=desktop,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,"pinned collector execution failed")
        rows=json.loads(output.read_text());output.unlink()
        lock=json.loads((desktop/"package-lock.json").read_text())
        mismatches=[]
        for row in rows:
            origin=lock["packages"][row["origin"]]
            self.assertEqual(row["version"],origin["version"])
            self.assertEqual(row["name"],origin.get("name",row["origin"].rsplit("node_modules/",1)[1]))
            dest=lock["packages"].get(row["dest"])
            if dest is not None and (row["version"]!=dest.get("version") or row["name"]!=dest.get("name",row["dest"].rsplit("node_modules/",1)[1])):
                mismatches.append(row)
            self.pkg("resources/app/"+row["dest"],row["name"],row["version"])
        self.assertTrue(mismatches,"expected to reproduce actual lock-layout mismatch")
        for row in mismatches:
            print("D6_NPM_RELOCATION "+json.dumps(row,sort_keys=True))
        with self.assertRaisesRegex(ValueError,"npm lock version/name mismatch"):
            self.classify(lock=lock)
        print("D6_NPM_COLLECTOR_REPRODUCED count="+str(len(mismatches)))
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
