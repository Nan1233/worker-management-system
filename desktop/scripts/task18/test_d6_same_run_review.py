import copy,json,os,pathlib,tempfile,unittest
from test_sbom_components import s
d=s.load("d6-same-run-review");v=d.v
class ReviewTests(unittest.TestCase):
    def setUp(self):
        t=tempfile.TemporaryDirectory();self.addCleanup(t.cleanup)
        self.base=pathlib.Path(t.name).resolve();self.root=self.base/"bundle";self.root.mkdir()
        self.stage=self.base/"stage";self.schemas=os.environ["TASK18_SCHEMA_DIR"]
        self.source=os.environ["GITHUB_SHA"];self.run=os.environ["GITHUB_RUN_ID"]
        raw={"node_modules/a/package.json":b'{"name":"a","version":"1.0.0"}',"node_modules/a/index.js":b"exports.x=1","electron/fixture.js":b"// synthetic"}
        for p,b in raw.items():
            f=self.root/p;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(b)
        self.custody=dict(scope="same-run-build-custody",source=self.source,run=self.run,expected_root={p:[len(b),v.sha(b)] for p,b in raw.items()})
        self.runtime=dict(source=self.source,run=self.run,layers={})
        self.lock={"packages":{"node_modules/a":{"version":"1.0.0"}}}
    def prepare(self):
        d.prepare(self.root,self.stage,self.source,self.run,None,self.schemas,self.custody,self.runtime,self.lock)
        self.assertFalse((self.stage/"verification-manifest.json").exists())
    def review(self):return d.review(self.root,self.stage,None,self.schemas,self.custody,self.runtime,self.lock)
    def test_two_stage_review(self):
        self.prepare();result=self.review()
        self.assertEqual(result["status"],"VERIFIED");self.assertEqual(result["scope"],"SAME_RUN_TECHNICAL_ONLY")
        self.assertEqual(result["external_authenticity"],"NOT_ASSESSED");self.assertFalse(result["distribution_approval"])
        self.assertTrue((self.stage/"verification-manifest.json").exists())
        print("D6_TRUST_REGRESSION "+json.dumps(result))
    def test_coordinated_omission(self):
        self.prepare()
        inv=d.read(self.stage/"exact-inventory.json");l=inv["layers"][0]
        victim=next(f for f in l["files"] if f["path"]=="node_modules/a/index.js")
        l["files"].remove(victim);c=next(c for c in l["components"] if c["id"]==victim["component"])
        c["file_evidence"]=[x for x in c["file_evidence"] if x["path"]!=victim["path"]]
        inv["components"]=s.components.consolidate(inv["layers"])
        ib=v.canonical(inv);(self.stage/"exact-inventory.json").write_bytes(ib)
        d.write(self.stage/"sbom.cdx.json",d.e.export(inv,ib))
        with self.assertRaisesRegex(ValueError,"actual file inventory mismatch"):self.review()
        self.assertFalse((self.stage/"verification-manifest.json").exists())
    def test_custody_and_external_claim_change(self):
        self.prepare();self.lock["packages"]["node_modules/a"]["version"]="9.0.0"
        with self.assertRaisesRegex(ValueError,"external input changed"):self.review()
        self.lock["packages"]["node_modules/a"]["version"]="1.0.0"
        (self.root/"electron/fixture.js").write_bytes(b"// altered")
        with self.assertRaisesRegex(ValueError,"custody root mismatch"):self.review()
        self.assertFalse((self.stage/"verification-manifest.json").exists())
    def test_expected_replacement(self):
        self.prepare();d.write(self.stage/"independent-expected.json",{"bundle":{}})
        with self.assertRaisesRegex(ValueError,"expected inventory changed"):self.review()
        self.assertFalse((self.stage/"verification-manifest.json").exists())
if __name__=="__main__":unittest.main()
