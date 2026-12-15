import os,pathlib,tempfile,unittest,subprocess,json,copy
from test_sbom_components import s
collector=s.load("collect-runtime-evidence")
class StrictTests(unittest.TestCase):
    def test_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve();p=root/"node.exe";p.write_bytes(b"fixture")
            claim=dict(source="a"*40,run="1",layer="bundle",path="node.exe",sha256=s.pe.sha(p),method="trusted-build-runtime-probe",status="verified",versions={"node":"22.1.0"})
            def build(c):return s.build(root,"a"*40,1,None,runtime_evidence=dict(source="a"*40,run="1",layers={"bundle":{"node.exe":c}}))
            result=build(claim)
            self.assertEqual(result["components"][0]["file_evidence"][0]["runtime_claim"],claim)
            cases=0
            for key in claim:
                bad=copy.deepcopy(claim);del bad[key]
                with self.subTest(missing=key),self.assertRaises(ValueError):build(bad)
                cases+=1
            for key,value in dict(source="b"*40,run="2",layer="other",path="other.exe",sha256="0"*64,method="unknown",status="unknown",versions={"python":"3.12.0"}).items():
                bad=dict(claim,**{key:value})
                with self.subTest(wrong=key),self.assertRaises(ValueError):build(bad)
                cases+=1
            for v in ({},{"node":"invalid"},{"node":"22.1.0","python":"3.12.0"}):
                with self.assertRaises(ValueError):build(dict(claim,versions=v))
                cases+=1
            with self.assertRaises(ValueError):build(dict(sha256=claim["sha256"],versions=claim["versions"]))
            cases+=1
            print("STRICT_CLAIM_ORACLE rejected="+str(cases))
    def test_electron_required(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve();p=root/"app.exe";p.write_bytes(b"x")
            claim=dict(source="a"*40,run="1",layer="bundle",path="app.exe",sha256=s.pe.sha(p),method="packaged-main-process.versions",status="verified",versions={"electron":"45.6.0","chrome":"1.2.3.4","node":"22.1.0","sqlite":"3.4.5"})
            def build(c):return s.build(root,"a"*40,1,None,runtime_evidence=dict(source="a"*40,run="1",layers={"bundle":{"app.exe":c}}))
            self.assertEqual(len(build(claim)["components"]),4)
            for key in claim["versions"]:
                v=dict(claim["versions"]);del v[key]
                with self.assertRaises(ValueError):build(dict(claim,versions=v))
class NativeTests(unittest.TestCase):
    def test_native_metadata(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve();src=root/"fixture.cs";dll=root/"fixture.dll";marker=root/"executed"
            src.write_text('using System.Reflection; [assembly: AssemblyFileVersion("1.2.3.4")] [assembly: AssemblyInformationalVersion("5.6.7")] public class Fixture { static Fixture(){System.IO.File.WriteAllText('+json.dumps(str(marker))+',"executed");} }')
            csc=pathlib.Path(os.environ["WINDIR"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"
            subprocess.run([str(csc),"/nologo","/target:library","/out:"+str(dll),str(src)],check=True)
            src.unlink()
            def read(p):return collector.native_metadata(p,s.pe.sha(p),"a"*40,1,"bundle",p.name)
            claim=read(dll)
            self.assertEqual(claim["versions"],{"file":"1.2.3.4","product":"5.6.7"})
            self.assertEqual(claim["status"],"metadata-only")
            result=s.build(root,"a"*40,1,None,runtime_evidence=dict(source="a"*40,run="1",layers={"bundle":{"fixture.dll":claim}}))
            self.assertEqual(result["components"][0]["version_status"],"metadata-only")
            self.assertEqual(result["components"][0]["file_evidence"][0]["runtime_claim"],claim)
            self.assertFalse(marker.exists())
            print("NATIVE_ORACLE "+json.dumps(claim)+" entrypoint_executed=false")
            with self.assertRaisesRegex(ValueError,"checksum"):collector.native_metadata(dll,"0"*64,"a"*40,1,"bundle",dll.name)
            invalid=root/"invalid.dll";invalid.write_bytes(b"not PE")
            with self.assertRaises(ValueError):read(invalid)
            # Remove PE resource directory RVA and size without loading the DLL.
            import struct
            data=bytearray(dll.read_bytes());off=struct.unpack_from("<I",data,60)[0]+24
            magic=struct.unpack_from("<H",data,off)[0];directory=off+(96 if magic==0x10b else 112)
            data[directory+16:directory+24]=b"\0"*8
            bare=root/"bare.dll";bare.write_bytes(data)
            missing=read(bare);self.assertEqual(missing["status"],"unresolved");self.assertEqual(missing["versions"],{})
            print("NATIVE_NO_RESOURCE "+json.dumps(missing))
if __name__=="__main__":unittest.main()
