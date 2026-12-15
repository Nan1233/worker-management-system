import json,os,pathlib,subprocess,sys,tempfile,unittest
HERE=pathlib.Path(__file__).resolve().parent
class LogTests(unittest.TestCase):
    def test_native_nonzero(self):
        with tempfile.TemporaryDirectory() as tmp:
            script="$ErrorActionPreference='Stop'; . '"+str(HERE/"d6-private-log.ps1")+"'; Invoke-D6Private -Code NATIVE -Action { & python -c 'import sys; print(\"SYNTHETIC_PRIVATE_MARKER\"); sys.exit(7)'; Write-Output 'unreachable' }"
            p=subprocess.run(["pwsh","-NoProfile","-NonInteractive","-Command",script],env=dict(os.environ,RUNNER_TEMP=tmp),capture_output=True,text=True)
            self.assertNotEqual(p.returncode,0);self.assertNotIn("SYNTHETIC_PRIVATE_MARKER",p.stdout+p.stderr);self.assertNotIn(" PASS",p.stdout);self.assertIn("FAIL",p.stderr)
    def test_summary_allowlist(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);(root/"d6-stage").mkdir();(root/"d6-inputs").mkdir()
            m=dict(status="VERIFIED",trust_scope="SAME_RUN_TECHNICAL_ONLY",source="a"*40,run="123",inventory_sha256="b"*64,sbom_sha256="c"*64,files=3,components=2,manifest="SYNTHETIC_PRIVATE_MARKER")
            c=dict(layers=2,physical_entries=3,physical_bytes=100,runtime_claims=1,internal_paths=["SYNTHETIC_PRIVATE_MARKER"])
            mp=root/"d6-stage/verification-manifest.json";cp=root/"d6-inputs/capture-summary.json"
            def run(a,b):
                mp.write_text(json.dumps(a));cp.write_text(json.dumps(b))
                return subprocess.run([sys.executable,str(HERE/"d6-public-summary.py"),tmp],capture_output=True,text=True)
            p=run(m,c);self.assertEqual(p.returncode,0,p.stderr);self.assertNotIn("SYNTHETIC_PRIVATE_MARKER",p.stdout)
            out=json.loads(p.stdout.split(" ",1)[1]);self.assertEqual(set(out),{"status","scope","distribution_approval","source","run","inventory_sha256","sbom_sha256","files","components","layers","physical_entries","physical_bytes","runtime_claims","manifest_sha256"})
            for a,b in [(dict(m,sbom_sha256="bad"),c),(dict(m,files=True),c),(m,dict(c,layers=-1))]:
                p=run(a,b);self.assertNotEqual(p.returncode,0);self.assertEqual(p.stdout,"")
    def test_distribution_exclusion(self):
        w=(HERE.parents[2]/".github/workflows/task18-dedicated-delivery.yml").read_text()
        for name in ("Retain dedicated bundle before runner exits","Publish approved private release directly from runner"):
            part=w.split("- name: "+name,1)[1].split("\n      - ",1)[0]
            self.assertIn("env.KTC_TASK18_D6_TECHNICAL != 'true'",part);self.assertIn("github.event_name == 'workflow_dispatch'",part)
if __name__=="__main__":unittest.main()
