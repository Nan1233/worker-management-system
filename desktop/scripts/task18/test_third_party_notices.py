import os,pathlib,tempfile,unittest
import test_d6_same_run_review as fixture
d=fixture.d;n=d.load("third-party-notices")
class NoticesTests(unittest.TestCase):
    def test_actual_fixture_notice_bytes(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            p=t.root/"node_modules/a/LICENSE";raw=b"Copyright synthetic owner\r\nMIT fixture text\r\n";p.write_bytes(raw)
            t.custody["expected_root"]=d.v.enumerate_tree(t.root)
            # LICENSE sorts before index.js in canonical string order, even on Windows.
            self.assertEqual(p.read_bytes(),raw)
            scan=d.s.scan(t.root)
            self.assertEqual([x["path"] for x in scan],sorted(t.custody["expected_root"]))
            self.assertEqual(next(x["sha256"] for x in scan if x["path"]=="node_modules/a/LICENSE"),d.v.sha(raw))
            t.prepare();t.review()
            ib=(t.stage/"exact-inventory.json").read_bytes();bb=(t.stage/"sbom.cdx.json").read_bytes()
            trust=dict(source=t.source,run=t.run,inventory_sha256=d.v.sha(ib),sbom_sha256=d.v.sha(bb),expected_files=d.read(t.stage/"independent-expected.json"))
            report,texts=n.collect(t.root,ib,bb,trust,t.schemas,runtime=t.runtime,lock=t.lock)
            c=next(c for c in report["components"] if c["name"]=="a")
            self.assertEqual(c["notice_candidates"][0]["sha256"],d.v.sha(raw));self.assertEqual(c["license_concluded"],"NOASSERTION")
            self.assertIn(raw,n.render(report,texts));self.assertFalse(report["distribution_approval"])
            p.write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError,"trusted expected inventory mismatch"):n.collect(t.root,ib,bb,trust,t.schemas,runtime=t.runtime,lock=t.lock)
        finally:t.doCleanups()
    def test_runtime_notice_layer_location(self):
        from unittest.mock import patch
        import json
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);layer="gui!/payload.zip"
            rows={};components=[]
            for name,leaf in (("Node.js","Node-LICENSE.txt"),("Python","Python-LICENSE.txt")):
                p=root/"runtime"/leaf;p.parent.mkdir(exist_ok=True);p.write_bytes(name.encode())
                rel="runtime/"+leaf;rows[rel]=(p.stat().st_size,d.v.sha(p.read_bytes()))
                components.append(dict(id=name,name=name,kind="runtime",version="1.2.3",location=layer,file_evidence=[],license_declared="NOASSERTION"))
            def discover(root_arg,tool,work,on_layer):
                on_layer(root,layer,rows,"gui")
            verified=dict(source="a"*40,run="1",inventory_sha256="b"*64,sbom_sha256="c"*64)
            with patch.object(n.v,"verify",return_value=verified),patch.object(n.v,"discover",side_effect=discover):
                report,texts=n.collect(root,json.dumps(dict(components=components,layers=[])).encode(),b"",{},None)
            for row in report["components"]:
                self.assertEqual(len(row["notice_candidates"]),1)
                self.assertEqual(row["status"],"REVIEW_REQUIRED")
                self.assertEqual(row["license_concluded"],"NOASSERTION")
    def test_unknown_license_is_not_inferred(self):
        self.assertEqual(n.normalize("Apache 2.0"),"Apache-2.0")
        for x in ("NOASSERTION","MIT OR ISC","SEE LICENSE IN LICENSE","custom"):self.assertEqual(n.normalize(x),"NOASSERTION")
    def test_notice_render_rejects_substitution(self):
        report={"components":[{"notice_candidates":[{"layer":"bundle","path":"LICENSE","sha256":"0"*64}]}]}
        with self.assertRaisesRegex(ValueError,"notice checksum mismatch"):n.render(report,{("bundle","LICENSE"):(b"fake","0"*64)})
if __name__=="__main__":unittest.main()
