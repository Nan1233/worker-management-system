import pathlib,tempfile,unittest,shutil
import test_d6_same_run_review as fixture
d=fixture.d;f=d.load("final-delivery-evidence")
class FinalEvidenceTests(unittest.TestCase):
    def test_assembly_and_admission(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            t.prepare();t.review()
            inputs=t.base/"inputs";inputs.mkdir()
            d.write(inputs/"runtime.json",t.runtime);d.write(inputs/"npm-lock.json",t.lock)
            out=t.base/"final-evidence"
            f.assemble(t.root,t.stage,inputs,t.schemas,None,out)
            bundle=t.base/"delivery";shutil.copytree(t.root,bundle);shutil.copytree(out,bundle/"final-evidence")
            review=dict(source=t.source,run=t.run,dependency_license_review=True,reviewed_delivery_evidence_sha256=d.v.sha((out/"delivery-evidence.json").read_bytes()))
            f.admission(bundle,review)
            with self.assertRaisesRegex(ValueError,"not independently approved"):f.admission(bundle,dict(review,reviewed_delivery_evidence_sha256="0"*64))
            (bundle/"final-evidence/notices/THIRD_PARTY_NOTICES.txt").write_bytes(b"altered")
            with self.assertRaisesRegex(ValueError,"bytes mismatch"):f.admission(bundle,review)
        finally:t.doCleanups()
    def test_missing_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError,"mandatory final evidence missing"):f.admission(pathlib.Path(tmp),{})
if __name__=="__main__":unittest.main()
