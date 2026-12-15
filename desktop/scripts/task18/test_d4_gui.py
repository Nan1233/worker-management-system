import json,copy,unittest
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
if __name__=="__main__":unittest.main()
