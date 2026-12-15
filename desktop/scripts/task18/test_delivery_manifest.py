import pathlib
import struct
import tempfile
import unittest
from unittest.mock import patch

from test_delivery_sqlite import make_db, stamp, IDENTITY, OTHER, v
import test_delivery_xlsx

PHASES = {'setup-initial': (1,2), 'setup-restart': (1,2), 'setup-upgrade': (2,3), 'setup-rollback': (1,2), 'portable-initial': (1,2), 'portable-restart': (1,2)}

class DeliveryManifest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name).resolve()
        self.m = dict(synthetic=True, build=dict(asar=False), files=[], snapshots=[], workbooks=[])
        for name in ('1.9.26/KTC-Task18-Setup.exe', '1.9.26/KTC-Task18-Portable.exe', '1.9.27/KTC-Task18-Setup.exe'):
            p = self.root / name
            p.parent.mkdir(exist_ok=True)
            data = bytearray(90)
            data[:2] = b'MZ'
            struct.pack_into('<I', data, 60, 64)
            data[64:68] = b'PE\0\0'
            struct.pack_into('<H', data, 68, 0x8664)
            struct.pack_into('<H', data, 88, 0x20b)
            p.write_bytes(data)
            self.m['files'].append(dict(name=name, size=len(data), sha256=v.digest(p),version=name.split('/')[0],schema=2 if name.startswith('1.9.27') else 1))
        for phase, (schema, revision) in PHASES.items():
            folder = self.root / phase
            folder.mkdir()
            identity = IDENTITY if phase.startswith('setup-') else OTHER
            record = make_db(folder / 'after.sqlite', schema, revision, identity)
            self.m['snapshots'].append(dict(phase=phase, name=phase+'/after.sqlite', **record))
            fixture = test_delivery_xlsx.DeliveryXLSX()
            basename='final-MAI.xlsx' if phase.endswith('-initial') else ('upgrade-MAI.xlsx' if phase=='setup-upgrade' else 'restart-MAI.xlsx')
            fixture.p = folder / basename
            fixture.fixture(version=stamp(revision), output=190+revision, visible_output=190+revision)
            self.m['workbooks'].append(dict(phase=phase, name=phase+'/'+basename, sha256=v.digest(fixture.p)))

    def verify(self):
        # Mock only package extraction; this suite proves manifest composition, not real EXE acceptance.
        with patch.object(v,'packaged_pe',side_effect=lambda p,sha,expected: (v.pe(p),dict(inner_arch='x64',synthetic_transport=True))[1]) as mocked:
            result=v.verify(self.root,self.m)
            self.assertEqual(mocked.call_count,3)
            return result

    def reject(self, msg):
        with self.assertRaisesRegex(ValueError, msg):
            self.verify()

    def test_valid_manifest(self):
        result = self.verify()
        self.assertEqual(result['status'], 'PASS')
        self.assertEqual(len(result['files']), 15)

    def test_missing_workbook(self):
        (self.root / self.m['workbooks'][0]['name']).unlink()
        self.reject('missing')

    def test_missing_phase(self):
        self.m['snapshots'].pop()
        self.reject('wrong snapshot set')

    def test_duplicate_phase(self):
        self.m['workbooks'][-1] = self.m['workbooks'][0].copy()
        self.reject('wrong workbook set')

    def test_exe_hash(self):
        self.m['files'][0]['sha256'] = '0'*64
        self.reject('hash mismatch')

    def test_profile_collision(self):
        for record in self.m['snapshots']:
            if record['phase'].startswith('portable-'):
                p = self.root / record['name']
                p.unlink()
                record.update(make_db(p, identity=IDENTITY))
        self.reject('profile collision')

    def test_identity_change(self):
        self.m['snapshots'][1]['identity'] = OTHER
        self.reject('identity changed')

    def test_upgrade_revision(self):
        self.m['snapshots'][2]['revision'] = 2
        self.reject('unexpected phase revision')

    def test_rollback_revision(self):
        self.m['snapshots'][3]['revision'] = 3
        self.reject('unexpected phase revision')

    def test_upgrade_pre_mutation_workbook_rejected(self):
        record=self.m['workbooks'][2]
        p=self.root/record['name']
        before=p.with_name('restart-MAI.xlsx')
        p.rename(before)
        record['name']='setup-upgrade/restart-MAI.xlsx'
        self.reject('unexpected workbook path')

    def test_workbook_version(self):
        record = self.m['workbooks'][2]
        fixture = test_delivery_xlsx.DeliveryXLSX()
        fixture.p = self.root / record['name']
        fixture.fixture()
        record['sha256'] = v.digest(fixture.p)
        self.reject('metadata version')

if __name__ == '__main__':
    unittest.main()
