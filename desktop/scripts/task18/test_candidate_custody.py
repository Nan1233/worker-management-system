import hashlib
import pathlib
import tempfile
import unittest
import candidate_custody as c

class CustodyTests(unittest.TestCase):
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
