import importlib.util
import pathlib
import struct
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('delivery', pathlib.Path(__file__).with_name('verify-delivery.py'))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)

class DeliveryPE(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name).resolve()
        self.p = self.root / 'fixture.exe'
        data = bytearray(90)
        data[:2] = b'MZ'
        struct.pack_into('<I', data, 60, 64)
        data[64:68] = b'PE\0\0'
        struct.pack_into('<H', data, 68, 0x8664)
        struct.pack_into('<H', data, 88, 0x20b)
        self.p.write_bytes(data)
        self.sha = v.digest(self.p)

    def test_valid_header(self):
        self.assertEqual(v.checked(self.root, 'fixture.exe', self.sha), self.p)
        v.pe(self.p)

    def test_missing(self):
        with self.assertRaisesRegex(ValueError, 'missing'):
            v.checked(self.root, 'absent.exe', self.sha)

    def test_wrong_hash(self):
        with self.assertRaisesRegex(ValueError, 'hash mismatch'):
            v.checked(self.root, 'fixture.exe', '0'*64)

    def test_invalid_hash(self):
        with self.assertRaisesRegex(ValueError, 'invalid SHA256'):
            v.checked(self.root, 'fixture.exe', 'bad')

    def test_traversal(self):
        with self.assertRaisesRegex(ValueError, 'unsafe path'):
            v.checked(self.root, '../fixture.exe', self.sha)

    def test_truncated_header(self):
        self.p.write_bytes(b'MZ')
        with self.assertRaisesRegex(ValueError, 'invalid DOS'):
            v.pe(self.p)

    def test_wrong_machine(self):
        data = bytearray(self.p.read_bytes())
        struct.pack_into('<H', data, 68, 0x14c)
        self.p.write_bytes(data)
        with self.assertRaisesRegex(ValueError, 'not x64'):
            v.pe(self.p)

    def test_bad_offset(self):
        data = bytearray(self.p.read_bytes())
        struct.pack_into('<I', data, 60, 9999)
        self.p.write_bytes(data)
        with self.assertRaisesRegex(ValueError, 'invalid PE offset'):
            v.pe(self.p)

if __name__ == '__main__':
    unittest.main()
