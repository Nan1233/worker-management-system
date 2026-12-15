import importlib.util,pathlib,tempfile,unittest,subprocess
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('layers',pathlib.Path(__file__).with_name('verify-pe-layers.py'))
v=importlib.util.module_from_spec(spec);spec.loader.exec_module(v)
class Inventory(unittest.TestCase):
    def check(self,listing,size=1):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t);dest=root/'out'
            def run(cmd,**kw):
                if cmd[1]=='l':return subprocess.CompletedProcess(cmd,0,listing,'')
                with (dest/'member').open('wb') as f:f.truncate(size)
                return subprocess.CompletedProcess(cmd,0,b'',b'')
            with patch.object(v.subprocess,'run',side_effect=run):v.extract(root/'archive',dest,'mock')
    def test_unknown_nsis_size(self):
        self.check('Path = member\nSize = \n')
    def test_invalid_size(self):
        with self.assertRaisesRegex(ValueError,'invalid listed size'):self.check('Path = member\nSize = -1\n')
    def test_known_oversize(self):
        with self.assertRaisesRegex(ValueError,'payload exceeds limit'):self.check('Path = member\nSize = 2147483649\n')
    def test_unknown_actual_oversize(self):
        with self.assertRaisesRegex(ValueError,'actual payload exceeds limit'):self.check('Path = member\nSize = \n',2147483649)
    def test_traversal(self):
        with self.assertRaisesRegex(ValueError,'unsafe payload path'):self.check('Path = ../member\nSize = \n')
