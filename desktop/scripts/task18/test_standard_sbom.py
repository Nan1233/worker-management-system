import os,pathlib,tempfile,unittest,copy,json
from test_sbom_components import s
v=s.load("verify-standard-sbom");e=s.load("export-cyclonedx")
class Tests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup);self.root=pathlib.Path(t.name).resolve()
        (self.root/"a.txt").write_bytes(b"abc");(self.root/"b.txt").write_bytes(b"def")
        self.inv=s.build(self.root,"a"*40,1,None)
        import hashlib
        self.expected={"bundle":{p:[3,hashlib.sha256(data).hexdigest()] for p,data in [("a.txt",b"abc"),("b.txt",b"def")]}}
    def check(self,inv=None,mutate=None,trust_mutate=None):
        inv=self.inv if inv is None else inv
        ib=v.canonical(inv);bom=e.export(inv,ib)
        if mutate:mutate(bom)
        bb=v.canonical(bom);trust=dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=self.expected)
        if trust_mutate:trust_mutate(trust)
        return v.verify(self.root,ib,bb,trust,os.environ["TASK18_SCHEMA_DIR"])
    def test_valid(self):print("D4_ORACLE "+json.dumps(self.check()))
    def test_schema(self):
        for mutation in [lambda b:b.pop("bomFormat"),lambda b:b.update(specVersion="1.5"),lambda b:b["components"][0].update(type="invalid"),lambda b:b["components"][0].update(hashes=[{"alg":"SHA-256","content":"bad"}]),lambda b:b["components"][0].update(licenses=[{"license":{"id":"not-license"}}])]:
            with self.subTest(mutation=mutation),self.assertRaises(ValueError):self.check(mutate=mutation)
    def test_omission(self):
        inv=copy.deepcopy(self.inv);l=inv["layers"][0];f=l["files"].pop();cid=f["component"];l["components"]=[c for c in l["components"] if c["id"]!=cid];inv["components"]=[c for c in inv["components"] if c["id"]!=cid]
        with self.assertRaisesRegex(ValueError,"actual file inventory mismatch"):self.check(inv)
    def test_bytes(self):
        for data in (b"xyz",b"longer"):
            (self.root/"a.txt").write_bytes(data)
            with self.assertRaisesRegex(ValueError,"trusted expected inventory mismatch"):self.check()
        (self.root/"a.txt").unlink()
        with self.assertRaises(ValueError):self.check()
    def test_extra(self):
        (self.root/"extra").write_bytes(b"x")
        with self.assertRaises(ValueError):self.check()
    def test_owner(self):
        inv=copy.deepcopy(self.inv);inv["layers"][0]["files"][0]["component"]="bad"
        with self.assertRaisesRegex(ValueError,"missing component owner"):self.check(inv)
    def test_fake(self):
        inv=copy.deepcopy(self.inv);c=copy.deepcopy(inv["components"][0]);c.update(name="fake",location="fake",file_evidence=[]);c["id"]=v.sha(v.canonical([c["location"],c["name"],c["version"]]));inv["components"].append(c);inv["layers"][0]["components"].append(c)
        with self.assertRaisesRegex(ValueError,"orphan component"):self.check(inv)
    def test_provenance(self):
        for field,value in [("source","b"*40),("run","2"),("inventory_sha256","0"*64),("sbom_sha256","0"*64)]:
            with self.assertRaises(ValueError):self.check(trust_mutate=lambda t:t.update({field:value}))
    def test_relationship(self):
        with self.assertRaises(ValueError):self.check(mutate=lambda b:b.update(dependencies=[{"ref":"missing","dependsOn":["bad"]}]))
    def test_duplicate(self):
        with self.assertRaises(ValueError):self.check(mutate=lambda b:b["components"].append(b["components"][0]))
if __name__=="__main__":unittest.main()
