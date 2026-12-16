import hashlib
import pathlib
import tempfile
import unittest
import candidate_custody as c

class CustodyTests(unittest.TestCase):
    def test_checkout_desktop_tree(self):
        from unittest.mock import patch
        with patch.object(c.subprocess, 'check_output', side_effect=[c.CANDIDATE.encode(), c.TREE.encode(), b'']) as git:
            c.verify_checkout('.')
            self.assertEqual(git.call_args_list[1].args[0][-1], 'HEAD:desktop')

    def test_junction_and_hardlink(self):
        import os
        import subprocess
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            real = root / 'real'
            real.mkdir()
            alias = root / 'alias'
            if os.name == 'nt':
                subprocess.run(['cmd', '/c', 'mklink', '/J', str(alias), str(real)], check=True, capture_output=True)
            else:
                alias.symlink_to(real, target_is_directory=True)
            try:
                with self.assertRaisesRegex(ValueError, 'reparse'):
                    c.reject_reparse(alias)
            finally:
                if os.name == 'nt':
                    alias.rmdir()
                else:
                    alias.unlink()
            entries = []
            for name in c.NAMES:
                p = real / name
                p.write_bytes(b'synthetic')
                entries.append(dict(name=name, bytes=9, sha256=hashlib.sha256(b'synthetic').hexdigest()))
            os.link(real / c.NAMES[0], root / 'hardlink')
            with self.assertRaisesRegex(ValueError, 'hardlink'):
                c.verify_packages(real, dict(candidate=c.CANDIDATE, tree=c.TREE, files=entries))

    def test_mutation_during_hash(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            entries = []
            for name in c.NAMES:
                (root / name).write_bytes(b'original')
                entries.append(dict(name=name, bytes=8, sha256=hashlib.sha256(b'original').hexdigest()))
            digest = hashlib.file_digest
            def mutate(f, algorithm):
                result = digest(f, algorithm)
                (root / c.NAMES[0]).write_bytes(b'changed-length')
                return result
            with patch.object(c.hashlib, 'file_digest', side_effect=mutate):
                with self.assertRaisesRegex(ValueError, 'changed during'):
                    c.verify_packages(root, dict(candidate=c.CANDIDATE, tree=c.TREE, files=entries))

    def test_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            entries = []
            for name in c.NAMES:
                data = name.encode()
                (root / name).write_bytes(data)
                entries.append(dict(name=name, bytes=len(data), sha256=hashlib.sha256(data).hexdigest()))
            m = dict(candidate=c.CANDIDATE, tree=c.TREE, files=entries)
            self.assertFalse(c.verify_packages(root, m)['official_acceptance'])
            with self.assertRaisesRegex(ValueError, 'identity'):
                c.verify_packages(root, dict(m, candidate='0'*40))
            with self.assertRaisesRegex(ValueError, 'inventory'):
                c.verify_packages(root, dict(m, files=[entries[0], entries[0]]))
            (root / c.NAMES[0]).write_bytes(b'tampered')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                c.verify_packages(root, m)

if __name__ == '__main__':
    unittest.main()
