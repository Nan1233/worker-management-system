import copy,os,pathlib,tempfile,unittest
import test_d6_same_run_review as fixture
d=fixture.d
n=d.load("d6-negative-verification");g=d.load("d6-technical-gate")
class NegativeTests(unittest.TestCase):
    def test_negative_cleanup(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            t.prepare();t.review()
            result=n.run(t.root,t.stage,t.schemas,t.custody,t.runtime,t.lock,None,fixture=True)
            self.assertEqual(len(result["cases"]),7);self.assertTrue(result["original_unchanged"]);self.assertEqual(result["scope"],"FIXTURE_ONLY")
            self.assertTrue(all(x=="REJECTED" for x in result["cases"].values()))
        finally:t.doCleanups()
    def test_fail_closed(self):
        with self.assertRaisesRegex(ValueError,"negative case accepted"):n.reject(lambda:None,"expected")
        with self.assertRaisesRegex(ValueError,"unexpected negative rejection"):n.reject(lambda:(_ for _ in ()).throw(ValueError("wrong")),"expected")
class GateTests(unittest.TestCase):
    def test_gate(self):
        tree,workflow,rc="a"*40,"b"*40,"c"*40
        review=dict(status="APPROVED",public_runner_processing_authorized=True,zero_cost_verified=True,sensitive_log_review=True,review_evidence="synthetic test only",reviewed_desktop_tree=tree,reviewed_workflow_blob=workflow,reviewed_rc_sha=rc)
        g.check(review,tree,workflow,rc)
        for k,val in (("status","BLOCKED"),("public_runner_processing_authorized",False),("zero_cost_verified",False),("sensitive_log_review",False),("review_evidence",None),("reviewed_desktop_tree","0"*40),("reviewed_workflow_blob","0"*40),("reviewed_rc_sha","0"*40)):
            with self.subTest(k=k),self.assertRaises(ValueError):g.check(dict(review,**{k:val}),tree,workflow,rc)
        for opts in (dict(retain=True),dict(publish=True),dict(event="workflow_dispatch")):
            with self.assertRaises(ValueError):g.check(review,tree,workflow,rc,**opts)
    def test_workflow_contract(self):
        w=(pathlib.Path(__file__).resolve().parents[3]/".github/workflows/task18-dedicated-delivery.yml").read_text()
        self.assertIn("d6-technical-gate.py",w)
        self.assertIn("d6-negative-verification.py",w)
        self.assertIn("persist-credentials: false",w)
        for step in ("Retain dedicated bundle before runner exits","Publish approved private release directly from runner"):
            body=w.split("- name: "+step,1)[1].split("\n      - name:",1)[0]
            self.assertIn("env.KTC_TASK18_D6_TECHNICAL != 'true'",body)
            self.assertIn("github.event_name == 'workflow_dispatch'",body)
if __name__=="__main__":unittest.main()
