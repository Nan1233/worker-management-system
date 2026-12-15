import json,copy,unittest,pathlib,sys,subprocess,os
from test_gui_resource import ResourceTests
from test_d4_final import check,s
class GuiIndependentTests(unittest.TestCase):
    def test_actual_gui(self):
        fixture=ResourceTests("test_actual_gui_source");fixture.setUp()
        try:
            for real in (False,True):
                fixture.compile(real=real)
                root=fixture.bundle;name=fixture.exe.name
                expected={"bundle":{name:[fixture.exe.stat().st_size,s.pe.sha(fixture.exe)]},name+"!/payload.zip":fixture.oracle}
                inv=s.build(root,"a"*40,1,None)
                print("D4_GUI "+json.dumps(check(root,inv,expected)))
                bad=copy.deepcopy(inv);bad["layers"].pop();bad["components"]=bad["layers"][0]["components"]
                with self.assertRaisesRegex(ValueError,"archive layer"):check(root,bad,expected)
                bad=copy.deepcopy(inv);bad["layers"][1]["resource"]["embedded_sha256"]="0"*64
                with self.assertRaisesRegex(ValueError,"embedded ZIP"):check(root,bad,expected)
                bad=copy.deepcopy(inv);bad["layers"][1]["files"].pop()
                with self.assertRaisesRegex(ValueError,"file inventory"):check(root,bad,expected)
            fixture.write_zip(fixture.zip,[("replacement",b"x")]);fixture.compile()
            with self.assertRaisesRegex(ValueError,"trusted expected inventory"):check(root,inv,expected)
        finally:
            fixture.tearDown();fixture.doCleanups()
    def test_windows_cli(self):
        from test_d4_final import v,e,SCHEMAS
        fixture=ResourceTests("test_actual_gui_source");fixture.setUp()
        try:
            fixture.compile();root=fixture.bundle;base=fixture.root;name=fixture.exe.name
            expected={"bundle":{name:[fixture.exe.stat().st_size,s.pe.sha(fixture.exe)]},name+"!/payload.zip":fixture.oracle}
            inv=s.build(root,"a"*40,1,None);ib=v.canonical(inv);bb=v.canonical(e.export(inv,ib))
            trust=base/"trust.json";data=dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=expected);trust.write_bytes(v.canonical(data))
            out=base/"out";here=pathlib.Path(__file__).parent
            def gen(dest):return subprocess.run([sys.executable,str(here/"generate-standard-sbom.py"),str(root),str(dest),str(trust),SCHEMAS],capture_output=True,text=True)
            result=gen(out);self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual((out/"exact-inventory.json").read_bytes(),ib);self.assertEqual((out/"sbom.cdx.json").read_bytes(),bb)
            cmd=[sys.executable,str(here/"verify-standard-sbom.py"),str(root),str(out/"exact-inventory.json"),str(out/"sbom.cdx.json"),str(trust),SCHEMAS]
            result=subprocess.run(cmd,capture_output=True,text=True);self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(json.loads(result.stdout),json.loads((out/"verification-manifest.json").read_bytes()))
            print("D4_WINDOWS_CLI "+json.dumps(dict(exe_sha256=s.pe.sha(fixture.exe),inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),manifest_sha256=s.pe.sha(out/"verification-manifest.json"),exit_code=0)))
            self.assertNotEqual(gen(out).returncode,0)
            self.assertNotEqual(gen(root/"inside").returncode,0);self.assertFalse((root/"inside").exists())
            for bad in (dict(data,sbom_sha256="0"*64),{k:x for k,x in data.items() if k!="expected_files"}):
                trust.write_bytes(v.canonical(bad));self.assertNotEqual(gen(base/"bad").returncode,0);self.assertFalse((base/"bad").exists())
            trust.write_bytes(v.canonical(data));fixture.write_zip(fixture.zip,[("replacement",b"x")]);fixture.compile()
            self.assertNotEqual(subprocess.run(cmd,capture_output=True).returncode,0);self.assertNotEqual(gen(base/"bad").returncode,0);self.assertFalse((base/"bad").exists())
        finally:
            fixture.tearDown();fixture.doCleanups()
if __name__=="__main__":unittest.main()
