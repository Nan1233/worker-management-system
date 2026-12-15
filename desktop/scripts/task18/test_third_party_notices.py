import os,pathlib,tempfile,unittest
import test_d6_same_run_review as fixture
d=fixture.d;n=d.load("third-party-notices")
class NoticesTests(unittest.TestCase):
    def test_actual_fixture_notice_bytes(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            p=t.root/"node_modules/a/LICENSE";raw=b"Copyright synthetic owner\r\nMIT fixture text\r\n";p.write_bytes(raw)
            t.custody["expected_root"]=d.v.enumerate_tree(t.root)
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
    def test_unknown_license_is_not_inferred(self):
        self.assertEqual(n.normalize("Apache 2.0"),"Apache-2.0")
        for x in ("NOASSERTION","MIT OR ISC","SEE LICENSE IN LICENSE","custom"):self.assertEqual(n.normalize(x),"NOASSERTION")
    def test_notice_render_rejects_substitution(self):
        report={"components":[{"notice_candidates":[{"layer":"bundle","path":"LICENSE","sha256":"0"*64}]}]}
        with self.assertRaisesRegex(ValueError,"notice checksum mismatch"):n.render(report,{("bundle","LICENSE"):(b"fake","0"*64)})
if __name__=="__main__":unittest.main()
