import os,pathlib,tempfile,unittest,copy
from unittest.mock import patch
from test_sbom_components import s
c=s.load("d6-collect-inputs")
class BindingTests(unittest.TestCase):
    def test_electron_layer_and_build_binding(self):
        source="a"*40;run="1";outer="1.9.26/KTC-Task18-Portable.exe";layer=outer+"!/app-64.7z"
        path="KTC Task18 Acceptance.exe";row=(3,"b"*64);expected={path:row,"resources/app/package.json":(7,"c"*64)}
        actual={outer:{"app-64.7z":(10,"d"*64)},layer:dict(expected)}
        build=dict(version="1.9.26",schema=1,sha256="e"*64)
        proof=dict(source=source,run=run,version="1.9.26",schema=1,profile="acceptance",ready=True,kind="portable",portableSha256="e"*64,packaged=True,method="packaged-main-process.versions",exeSha256="b"*64,runtimeVersions=dict(electron="45.6.0",chrome="1.2.3.4",node="22.1.0",sqlite="3.4.5"))
        l,p,claim=c.bind_electron(actual,outer,expected,proof,build,source,run)
        self.assertEqual((l,p,claim["sha256"]),(layer,path,row[1]))
        for mutate in (dict(portableSha256="0"*64),dict(source="0"*40),dict(exeSha256="0"*64),dict(version="1.9.27")):
            with self.assertRaises(ValueError):c.bind_electron(actual,outer,expected,dict(proof,**mutate),build,source,run)
        bad=copy.deepcopy(actual);bad[layer].pop("resources/app/package.json")
        with self.assertRaisesRegex(ValueError,"trusted build tree"):c.bind_electron(bad,outer,expected,proof,build,source,run)
    def test_runner_probe_bound_to_payload(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=pathlib.Path(tmp)/"node.exe";p.write_bytes(b"synthetic")
            digest=s.pe.sha(p)
            with patch.object(c.c,"collect",return_value={"probe":"fixture"}) as probe:
                self.assertEqual(c.bound_runner(p,(p.stat().st_size,digest),"node","a"*40,"1","gui!/payload.zip","runtime/node.exe"),{"probe":"fixture"})
                probe.assert_called_once()
                with self.assertRaisesRegex(ValueError,"trusted runner binary"):c.bound_runner(p,(p.stat().st_size,"0"*64),"node","a"*40,"1","gui!/payload.zip","runtime/node.exe")
                self.assertEqual(probe.call_count,1)
    def test_native_cache_preserves_provenance_and_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=pathlib.Path(tmp)/"x.dll";p.write_bytes(b"not PE")
            digest=s.pe.sha(p);cache={}
            first=c.native_claim(p,digest,"a"*40,"1","layer-a","x.dll",cache)
            second=c.native_claim(p,digest,"a"*40,"1","layer-b","y.dll",cache)
            self.assertEqual(first["status"],"unresolved");self.assertEqual(second["layer"],"layer-b");self.assertEqual(second["path"],"y.dll")
            self.assertEqual(second["sha256"],digest)
            p.write_bytes(b"altered")
            with self.assertRaisesRegex(ValueError,"checksum mismatch"):c.native_claim(p,digest,"a"*40,"1","layer-c","z.dll",cache)
if __name__=="__main__":unittest.main()
