import importlib.util,pathlib,tempfile,unittest
spec=importlib.util.spec_from_file_location("closure",pathlib.Path(__file__).with_name("final-closure.py"));c=importlib.util.module_from_spec(spec);spec.loader.exec_module(c)
class ClosureTests(unittest.TestCase):
    def test_bound_evidence_and_open(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=pathlib.Path(tmp);p=root/"evidence.txt";p.write_text("synthetic")
            source="a"*40;package="b"*64
            record=dict(source=source,package_sha256=package,requirements=[dict(id=k,status="OPEN") for k in c.REQUIRED])
            self.assertEqual(len(c.check(root,record,source,package)["pending"]),len(c.REQUIRED))
            for row in record["requirements"]:row.update(status="PASS",source=source,package_sha256=package,evidence=[dict(path=p.name,sha256=c.digest(p))])
            self.assertFalse(c.check(root,record,source,package)["official_acceptance"])
            with self.assertRaisesRegex(ValueError,"wrong package"):c.check(root,record,source,"c"*64)
            p.write_text("changed")
            with self.assertRaisesRegex(ValueError,"checksum"):c.check(root,record,source,package)
            record["requirements"].pop()
            with self.assertRaisesRegex(ValueError,"missing or duplicate"):c.check(root,record,source,package)
if __name__=="__main__":unittest.main()
