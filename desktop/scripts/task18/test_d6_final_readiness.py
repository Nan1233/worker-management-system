import os,pathlib,tempfile,unittest,subprocess,shutil
import test_d6_same_run_review as fixture
d=fixture.d;n=d.load("d6-negative-verification")
class FinalTests(unittest.TestCase):
    def test_real_archive_negative(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            a=pathlib.Path(os.environ["TASK18_ASAR_FIXTURE"])/"app.asar"
            shutil.copyfile(a,t.root/"app.asar")
            side=a.with_name("app.asar.unpacked")
            if side.exists():shutil.copytree(side,t.root/"app.asar.unpacked")
            t.custody["expected_root"]=d.v.enumerate_tree(t.root)
            before=d.v.enumerate_tree(t.root)
            t.prepare();t.review()
            result=n.run(t.root,t.stage,t.schemas,t.custody,t.runtime,t.lock,None,fixture=True)
            self.assertEqual(result["cases"]["missing_archive_layer"],"REJECTED")
            self.assertEqual(len(result["cases"]),8)
            self.assertEqual(d.v.enumerate_tree(t.root),before)
            inputs=t.base/"inputs";inputs.mkdir()
            d.write(inputs/"runtime.json",t.runtime);d.write(inputs/"npm-lock.json",t.lock)
            out=t.base/"final-evidence"
            record=d.load("final-delivery-evidence").assemble(t.root,t.stage,inputs,t.schemas,None,out)
            self.assertEqual(record["payload"],before)
            self.assertFalse(record["distribution_approval"])
            self.assertTrue((out/"notices/THIRD_PARTY_NOTICES.txt").is_file())

            print("D6_ARCHIVE_NEGATIVE REJECTED original_unchanged=true")
        finally:t.doCleanups()
    def test_pinned_oracle(self):
        # Controlled digest rows only; no actual binary attestation.
        s=d.s;v=d.v;pin=s.components.read(s.components.HERE/"sevenzip-lock.json")
        layer="gui!/payload.zip";path="runtime/7z.dll";digest=pin["files"]["7z.dll"]
        c=s.components.make("7-Zip",pin["version"],"runtime",layer+"!/runtime",{"pin_sha256":digest})
        f=dict(path=path,size=1,sha256=digest,component=c["id"])
        def check(row,component):
            v.verify_ownership({layer:dict(files=[row],components=[component])},{layer:{path:(row["size"],row["sha256"])}},{layer:{}},{},{},None)
        check(f,c)
        for changes in (dict(name="forged"),dict(version="99.0")):
            bad=dict(c,**changes);bad["id"]=v.sha(v.canonical([bad["location"],bad["name"],bad["version"]]))
            n.reject(lambda:check(dict(f,component=bad["id"]),bad),"pinned identity mismatch")
        n.reject(lambda:check(dict(f,sha256="0"*64),c),"pinned identity mismatch")
        self.assertEqual(f["sha256"],digest);self.assertEqual(c["name"],"7-Zip")
        print("D6_PINNED_NEGATIVE rejected=3 scope=controlled_digest")
    def test_private_streams(self):
        here=pathlib.Path(__file__).parent
        with tempfile.TemporaryDirectory() as tmp:
            env=dict(os.environ,RUNNER_TEMP=tmp)
            for mode,body in (("SUCCESS","Write-Output 'SYNTHETIC_PRIVATE_MARKER'; Write-Host 'SYNTHETIC_PRIVATE_MARKER'"),("COMPILER","[Console]::Error.WriteLine('SYNTHETIC_PRIVATE_MARKER'); throw 'SYNTHETIC_PRIVATE_MARKER'"),("ARCHIVE","Write-Error 'SYNTHETIC_PRIVATE_MARKER' -ErrorAction Stop"),("VERIFY","throw 'SYNTHETIC_PRIVATE_MARKER'")):
                # Native stdout/stderr are exercised via a child process below.
                if mode=="COMPILER":body="& python -c 'import sys; print(\"SYNTHETIC_PRIVATE_MARKER\",file=sys.stderr); sys.exit(7)'; if($LASTEXITCODE){throw 'compiler failed'}"
                script="$ErrorActionPreference='Stop'; . '"+str(here/"d6-private-log.ps1")+"'; Invoke-D6Private -Code '"+mode+"' -Action {"+body+"}"
                result=subprocess.run(["pwsh","-NoProfile","-NonInteractive","-Command",script],env=env,capture_output=True,text=True)
                self.assertNotIn("SYNTHETIC_PRIVATE_MARKER",result.stdout+result.stderr)
                self.assertEqual(result.returncode==0,mode=="SUCCESS")
            self.assertTrue(any("SYNTHETIC_PRIVATE_MARKER" in p.read_text(errors="replace") for p in pathlib.Path(tmp).glob("*.log")))
        print("D6_LOG_PROTECTION synthetic_streams=4")
if __name__=="__main__":unittest.main()
