import os,pathlib,tempfile,unittest,copy,json,shutil,subprocess,sys
from test_sbom_components import s
v=s.load("verify-standard-sbom");e=s.load("export-cyclonedx")
SCHEMAS=os.environ["TASK18_SCHEMA_DIR"]
def check(root,inv,expected,mutate=None):
    ib=v.canonical(inv);bom=e.export(inv,ib)
    if mutate:mutate(bom)
    bb=v.canonical(bom)
    return v.verify(root,ib,bb,dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=expected),SCHEMAS)
class ArchiveTests(unittest.TestCase):
    def test_real_asar(self):
        fixture=pathlib.Path(os.environ["TASK18_PACKAGE_NATIVE"])
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp).resolve()
            shutil.copyfile(fixture/"app.asar",root/"app.asar")
            shutil.copytree(fixture/"app.asar.unpacked",root/"app.asar.unpacked")
            expected={"bundle":{"app.asar":[(root/"app.asar").stat().st_size,s.pe.sha(root/"app.asar")]},"bundle!/app.asar":{}}
            for f in json.loads((fixture/"oracle.json").read_text()):
                expected["bundle" if f["unpacked"] else "bundle!/app.asar"][("app.asar.unpacked/" if f["unpacked"] else "")+f["path"]]=[f["size"],f["sha256"]]
            inv=s.build(root,"a"*40,1,None)
            print("D4_ASAR "+json.dumps(check(root,inv,expected)))
            bad=copy.deepcopy(inv);bad["layers"].pop();bad["components"]=bad["layers"][0]["components"]
            with self.assertRaisesRegex(ValueError,"archive layer"):check(root,bad,expected)
            bad=copy.deepcopy(inv);bad["layers"].append(dict(layer="fake",files=[],components=[]))
            with self.assertRaisesRegex(ValueError,"archive layer"):check(root,bad,expected)
            for i in (0,1):
                bad=copy.deepcopy(inv);bad["layers"][i]["files"].pop()
                with self.assertRaisesRegex(ValueError,"file inventory"):check(root,bad,expected)
            bad=copy.deepcopy(inv);bad["layers"][0]["files"].append(bad["layers"][0]["files"][-1])
            with self.assertRaisesRegex(ValueError,"file inventory"):check(root,bad,expected)
            bad=copy.deepcopy(inv);bad["components"][0]["name"]="conflict"
            with self.assertRaisesRegex(ValueError,"metadata conflict"):check(root,bad,expected)
            archive=root/"app.asar";data=bytearray(archive.read_bytes());data[-1]^=1;archive.write_bytes(data)
            with self.assertRaises(ValueError):check(root,inv,expected)
class SemanticTests(unittest.TestCase):
    def test_semantics_cli_offline(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=pathlib.Path(tmp).resolve();root=base/"bundle";root.mkdir();(root/"x").write_bytes(b"x")
            inv=s.build(root,"a"*40,1,None);expected={"bundle":{"x":[1,v.sha(b"x")]}}
            for mutation in [lambda b:b["components"][0].update(type="application"),lambda b:b["components"][0]["properties"][0].update(value="wrong"),lambda b:b["components"][0]["properties"].append(b["components"][0]["properties"][0]),lambda b:b["components"][0].update(description="unsupported"),lambda b:b["metadata"]["component"].update(name="wrong")]:
                with self.assertRaises(ValueError):check(root,inv,expected,mutation)
            ib=v.canonical(inv);bb=v.canonical(e.export(inv,ib));trust=base/"trust.json";trust.write_bytes(v.canonical(dict(source="a"*40,run="1",inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=expected)))
            cli=pathlib.Path(__file__).with_name("generate-standard-sbom.py")
            out=base/"out"
            cmd=[sys.executable,str(cli),str(root),str(out),str(trust),SCHEMAS]
            self.assertEqual(subprocess.run(cmd,capture_output=True).returncode,0)
            self.assertEqual((out/"exact-inventory.json").read_bytes(),ib)
            self.assertEqual((out/"sbom.cdx.json").read_bytes(),bb)
            print("D4_CLI manifest_sha256="+s.pe.sha(out/"verification-manifest.json"))
            (root/"x").write_bytes(b"y");cmd[3]=str(base/"bad")
            self.assertNotEqual(subprocess.run(cmd,capture_output=True).returncode,0)
            self.assertFalse((base/"bad").exists())
    def test_schema_offline(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            dest=pathlib.Path(tmp)/"schema";shutil.copytree(SCHEMAS,dest)
            document=e.export(dict(source="a"*40,run="1",components=[]),b"fixture")
            with patch("urllib.request.urlopen",side_effect=AssertionError("network forbidden")):
                v.schema.validate(document,dest)
                for name in ("LICENSE","bom-1.6.schema.json","spdx.schema.json"):
                    p=dest/name;original=p.read_bytes();p.write_bytes(original+b"x")
                    with self.assertRaises(ValueError):v.schema.validate(document,dest)
                    p.write_bytes(original)
                (dest/"spdx.schema.json").unlink()
                with self.assertRaises(FileNotFoundError):v.schema.validate(document,dest)
            with self.assertRaises(ValueError):v.parse(b'{"x":1,"x":2}')
if __name__=="__main__":unittest.main()
