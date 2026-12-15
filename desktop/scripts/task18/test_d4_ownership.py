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
if __name__=="__main__":unittest.main()
