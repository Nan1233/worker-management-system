import os,pathlib,tempfile,unittest,subprocess,shutil,sys,json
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
    def test_prepare_cli_package_native(self):
        t=fixture.ReviewTests("test_two_stage_review");t.setUp()
        try:
            here=pathlib.Path(__file__).resolve().parent
            archive=t.base/"package-native";archive.mkdir()
            subprocess.run(["node",str(here/"create-asar-fixture.cjs"),str(archive),"--package-native"],check=True)
            dest=t.root/"resources";dest.mkdir()
            shutil.copyfile(archive/"app.asar",dest/"app.asar")
            shutil.copytree(archive/"app.asar.unpacked",dest/"app.asar.unpacked")
            native="resources/app.asar.unpacked/node_modules/@scope/pkg/native.node"
            anchor="KTC Task18 Acceptance.exe"
            for name,data in [(anchor,b"synthetic electron"),("LICENSE.electron.txt",b"synthetic license"),("resources.pak",b"pak"),("vcruntime140.dll",b"native")]:
                (t.root/name).write_bytes(data)
            before=d.v.enumerate_tree(t.root)
            t.custody["expected_root"]=before
            def claim(path,method,status,versions,**extra):
                return dict(source=t.source,run=t.run,layer="bundle",path=path,sha256=before[path][1],method=method,status=status,versions=versions,**extra)
            t.runtime["layers"]={"bundle":{anchor:claim(anchor,"packaged-main-process.versions","verified",dict(electron="45.6.0",chrome="1.2.3.4",node="22.0.0",sqlite="3.0.0")),native:claim(native,"windows-pe-file-version","unresolved",{},upstream_verified=False,reason="synthetic native metadata"),"vcruntime140.dll":claim("vcruntime140.dll","windows-pe-file-version","metadata-only",dict(file="1.2.3.4"),upstream_verified=False)}}
            t.lock["packages"].update({"node_modules/@scope/pkg":{"version":"1.0.0"},"node_modules/@scope/pkg/node_modules/child":{"version":"2.0.0"}})
            inputs=t.base/"inputs";inputs.mkdir()
            for name,value in [("custody",t.custody),("runtime",t.runtime),("npm-lock",t.lock)]:
                d.write(inputs/(name+".json"),value)
            def cli(script,*args):
                result=subprocess.run([sys.executable,str(here/script),*map(str,args)],capture_output=True,text=True)
                self.assertEqual(result.returncode,0,result.stderr)
                return result.stdout
            args=(t.root,t.stage,t.schemas,inputs/"custody.json",inputs/"runtime.json",inputs/"npm-lock.json")
            self.assertIn("D6_STAGE_NOT_VERIFIED",cli("d6-same-run-review.py","prepare",*args))
            self.assertFalse((t.stage/"verification-manifest.json").exists())
            review=json.loads(cli("d6-same-run-review.py","review",*args))
            self.assertEqual(review["status"],"VERIFIED")
            inv=d.read(t.stage/"exact-inventory.json")
            physical=next(l for l in inv["layers"] if l["layer"]=="bundle")
            packed=next(l for l in inv["layers"] if l["layer"]=="bundle!/resources/app.asar")
            owner=next(c for c in packed["components"] if c["name"]=="@scope/pkg")
            self.assertEqual(next(f for f in physical["files"] if f["path"]==native)["component"],owner["id"])
            self.assertEqual(len({c["id"] for c in inv["components"]}),len(inv["components"]))
            self.assertEqual(inv["inventory_sha256"],d.v.sha(d.v.canonical([dict(path=p,size=v[0],sha256=v[1]) for p,v in sorted(before.items())])))
            result=n.run(t.root,t.stage,t.schemas,t.custody,t.runtime,t.lock,None,fixture=True)
            self.assertEqual(len(result["cases"]),8)
            self.assertTrue(result["original_unchanged"])
            out=t.base/"final-evidence"
            cli("final-delivery-evidence.py",t.root,t.stage,inputs,t.schemas,"",out)
            record=d.read(out/"delivery-evidence.json")
            self.assertEqual(record["payload"],{p:list(v) for p,v in before.items()})
            self.assertFalse(record["distribution_approval"])
            self.assertEqual(d.v.enumerate_tree(t.root),before)
            print("D6_PACKAGE_NATIVE_CLI PREPARE REVIEW NEGATIVE_8 FINAL_EVIDENCE PASS")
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
