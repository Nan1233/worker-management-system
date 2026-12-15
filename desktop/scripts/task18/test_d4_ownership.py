import copy,json,os,pathlib,tempfile,unittest
from test_sbom_components import s
v=s.load("verify-standard-sbom");e=s.load("export-cyclonedx")
class OwnershipTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=pathlib.Path(t.name).resolve()
        for p,data in {"node_modules/@x/a/package.json":b'{"name":"@x/a","version":"1.2.3"}',"node_modules/@x/a/index.js":b"x","electron/native.dll":b"native","app.exe":b"exe"}.items():
            f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(data)
        self.expected={"bundle":{p.relative_to(self.root).as_posix():[p.stat().st_size,s.pe.sha(p)] for p in self.root.rglob("*") if p.is_file()}}
        self.claim=dict(source="a"*40,run="1",layer="bundle",path="app.exe",sha256=s.pe.sha(self.root/"app.exe"),method="packaged-main-process.versions",status="verified",versions=dict(electron="45.6.0",chrome="1.2.3.4",node="22.1.0",sqlite="3.4.5"))
        self.runtime=dict(source="a"*40,run="1",layers={"bundle":{"app.exe":self.claim}})
        self.inv=s.build(self.root,"a"*40,1,None,runtime_evidence=self.runtime)
    def check(self,inv,runtime):
        ib=v.canonical(inv);bb=v.canonical(e.export(inv,ib))
        trust=dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=self.expected)
        return v.verify(self.root,ib,bb,trust,os.environ["TASK18_SCHEMA_DIR"],runtime_evidence=runtime)
    def mutate(self,name,changes):
        inv=copy.deepcopy(self.inv);l=inv["layers"][0]
        c=next(c for c in l["components"] if c["name"]==name);old=c["id"];c.update(changes)
        c["id"]=v.sha(v.canonical([c["location"],c["name"],c["version"]]))
        for f in l["files"]:
            if f["component"]==old:f["component"]=c["id"]
        inv["components"]=s.components.consolidate(inv["layers"])
        return inv
    def test_ownership(self):
        self.check(self.inv,self.runtime)
        for name,changes in [("@x/a",dict(name="fake")),("@x/a",dict(version="9.9.9")),("@x/a",dict(evidence={"fake":True})),("native.dll",dict(kind="first-party")),("Electron",dict(version="99.0.0")),("SQLite",dict(version="99.0.0"))]:
            with self.subTest(name=name,changes=changes),self.assertRaises(ValueError):self.check(self.mutate(name,changes),self.runtime)
        print("D4_OWNERSHIP_ORACLE rejected=6")
    def test_runtime_tampering(self):
        self.check(self.inv,self.runtime)
        for key,value in dict(source="b"*40,run="2",layer="wrong",path="wrong.exe",sha256="0"*64,method="wrong",status="wrong",versions={"electron":"1.0.0"}).items():
            runtime=copy.deepcopy(self.runtime);runtime["layers"]["bundle"]["app.exe"][key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):self.check(self.inv,runtime)
        with self.assertRaises(ValueError):self.check(self.inv,None)
        runtime=copy.deepcopy(self.runtime);runtime["layers"]["bundle"]["extra.exe"]=self.claim
        with self.assertRaises(ValueError):self.check(self.inv,runtime)
        print("D4_RUNTIME_TAMPER rejected=10")
    def test_wrong_file_owner(self):
        for name,data in [("package.json",b'{"name":"b","version":"2.0.0"}'),("index.js",b"b")]:
            p=self.root/"node_modules/b"/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
            self.expected["bundle"][p.relative_to(self.root).as_posix()]=[len(data),v.sha(data)]
        inv=s.build(self.root,"a"*40,1,None,runtime_evidence=self.runtime)
        self.check(inv,self.runtime)
        l=inv["layers"][0];a=next(c for c in l["components"] if c["name"]=="@x/a");b=next(c for c in l["components"] if c["name"]=="b")
        p="node_modules/@x/a/index.js"
        f=next(f for f in l["files"] if f["path"]==p)
        ev=next(x for x in a["file_evidence"] if x["path"]==p)
        a["file_evidence"].remove(ev);b["file_evidence"].append(dict(ev,detail=b["evidence"]));f["component"]=b["id"]
        inv["components"]=s.components.consolidate(inv["layers"])
        with self.assertRaisesRegex(ValueError,"npm ownership identity mismatch"):self.check(inv,self.runtime)
        print("D4_WRONG_OWNER rejected=1")
    def test_pinned_identity_forgery(self):
        # Controlled digest oracle for the actual lock, not a fresh binary attestation.
        pin=s.components.read(s.components.HERE/"sevenzip-lock.json")
        layer="gui!/payload.zip";path="runtime/7z.dll";digest=pin["files"]["7z.dll"]
        c=s.components.make("7-Zip",pin["version"],"runtime",layer+"!/runtime",{"pin_sha256":digest})
        f=dict(path=path,size=1,sha256=digest,component=c["id"])
        def verify(row,component):
            v.verify_ownership({layer:dict(files=[row],components=[component])},{layer:{path:(row["size"],row["sha256"])}},{layer:{}},{},{},None)
        verify(f,c)
        for change in (dict(name="forged"),dict(version="99.0"),dict(kind="first-party"),dict(location=layer+"!/other")):
            bad=dict(c,**change);bad["id"]=v.sha(v.canonical([bad["location"],bad["name"],bad["version"]]))
            with self.assertRaisesRegex(ValueError,"pinned identity mismatch"):verify(dict(f,component=bad["id"]),bad)
        with self.assertRaisesRegex(ValueError,"pinned identity mismatch"):verify(dict(f,sha256="0"*64),c)
        print("D4_PINNED_ORACLE rejected=5 scope=controlled-digest-not-binary-attestation")
    def test_coordinated_runtime_tampering(self):
        runtime=copy.deepcopy(self.runtime)
        runtime["layers"]["bundle"]["app.exe"]["versions"]["electron"]="99.0.0"
        forged=s.build(self.root,"a"*40,1,None,runtime_evidence=runtime)
        self.check(forged,runtime)
        with self.assertRaisesRegex(ValueError,"runtime evidence mismatch"):self.check(forged,self.runtime)
        p=self.root/"other.exe";p.write_bytes(b"other binary")
        self.expected["bundle"]["other.exe"]=[p.stat().st_size,s.pe.sha(p)]
        moved=copy.deepcopy(self.runtime)
        claim=moved["layers"]["bundle"].pop("app.exe")
        claim.update(path="other.exe",sha256=s.pe.sha(p))
        moved["layers"]["bundle"]["other.exe"]=claim
        forged=s.build(self.root,"a"*40,1,None,runtime_evidence=moved)
        self.check(forged,moved)
        with self.assertRaisesRegex(ValueError,"runtime evidence mismatch"):self.check(forged,self.runtime)
        print("D4_COORDINATED_RUNTIME rejected=2")
if __name__=="__main__":unittest.main()
