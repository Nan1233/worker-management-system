import copy
import importlib.util
import pathlib
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('closure', pathlib.Path(__file__).with_name('final-closure.py'))
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)


class ClosureTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.repo = self.root / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.git('config', 'user.name', 'Fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        (self.repo / 'implementation').write_text('original')
        self.git('add', '.')
        self.git('commit', '-qm', 'original')
        self.old = self.git('rev-parse', 'HEAD')
        self.git('commit', '--allow-empty', '-qm', 'unchanged')
        self.source = self.git('rev-parse', 'HEAD')
        self.package = 'b' * 64
        self.p = self.root / 'evidence.txt'
        self.p.write_text('synthetic test fixture only')
        self.record = dict(version=2, source=self.source, package_sha256=self.package,
                           requirements=[dict(id=k, status='OPEN') for k in c.REQUIRED])
        self.catalog = dict(version=1, entries=[])

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.repo), *args], stderr=subprocess.STDOUT).decode().strip()

    def add(self, rid, component, *, source=None, binary=None, kind='synthetic', run=1):
        row = next(r for r in self.record['requirements'] if r['id'] == rid)
        row.update(status='PASS', source=self.source, package_sha256=self.package)
        e = dict(component=component, binding=c.POLICY[rid][component], path=self.p.name,
                 sha256=c.digest(self.p), source=source or self.source,
                 package_sha256=binary or self.package, run_id=run, job_id=run+100, kind=kind)
        row.setdefault('evidence', []).append(e)
        self.catalog['entries'].append(dict(e, requirement=rid, target_source=self.source,
                                            target_package_sha256=self.package))
        return e

    def check(self):
        return c.check(self.root, self.record, self.source, self.package, catalog=self.catalog, repo=self.repo)

    def test_legacy_contract(self):
        self.record.pop('version')
        self.assertEqual(len(self.check()['pending']), len(c.REQUIRED))
        for row in self.record['requirements']:
            row.update(status='PASS', source=self.source, package_sha256=self.package,
                       evidence=[dict(path=self.p.name, sha256=c.digest(self.p))])
        self.assertFalse(self.check()['official_acceptance'])
        self.assertFalse(self.check()['native_acceptance'])
        with self.assertRaisesRegex(ValueError, 'wrong package'):
            c.check(self.root, self.record, self.source, 'c'*64)

    def test_multi_run(self):
        self.add('OF-09', 'local-recovery', source=self.old, run=1)
        self.add('OF-09', 'nas-smb', source=self.old, binary='c'*64, kind='native', run=2)
        result = self.check()
        self.assertNotIn('OF-09', result['pending'])
        self.assertEqual(len(result['inherited']), 2)
        self.assertFalse(result['official_acceptance'])

    def test_affected(self):
        (self.repo / 'implementation').write_text('changed')
        self.git('commit', '-qam', 'changed')
        self.source = self.git('rev-parse', 'HEAD')
        self.record['source'] = self.source
        self.add('OF-09', 'local-recovery', source=self.old)
        self.add('OF-09', 'nas-smb', kind='native', run=2)
        with self.assertRaisesRegex(ValueError, 'affected evidence'):
            self.check()

    def test_unknown_strict(self):
        self.add('D7', 'complete', source=self.old)
        with self.assertRaisesRegex(ValueError, 'strict identity'):
            self.check()

    def test_downgrade(self):
        e = self.add('D6', 'complete')
        e['binding'] = 'source'
        self.catalog['entries'][0]['binding'] = 'source'
        with self.assertRaisesRegex(ValueError, 'classification downgrade'):
            self.check()

    def test_wrong_binary(self):
        self.add('D6', 'complete', binary='c'*64)
        with self.assertRaisesRegex(ValueError, 'wrong binary'):
            self.check()

    def test_checksum(self):
        self.add('D6', 'complete')
        self.p.write_text('changed')
        with self.assertRaisesRegex(ValueError, 'checksum'):
            self.check()

    def test_missing_component(self):
        self.add('OF-08', 'ipc')
        with self.assertRaisesRegex(ValueError, 'mandatory component'):
            self.check()

    def test_synthetic_native(self):
        self.add('OF-01', 'native-excel')
        with self.assertRaisesRegex(ValueError, 'Native evidence'):
            self.check()

    def test_duplicate(self):
        self.record['requirements'].append(copy.deepcopy(self.record['requirements'][0]))
        with self.assertRaisesRegex(ValueError, 'duplicate requirements'):
            self.check()

    def test_unsafe_path(self):
        self.add('D6', 'complete')['path'] = '../evidence.txt'
        with self.assertRaisesRegex(ValueError, 'unsafe evidence path'):
            self.check()

    def test_unreviewed(self):
        self.add('OF-01', 'native-excel', kind='native')
        self.catalog['entries'].clear()
        with self.assertRaisesRegex(ValueError, 'independently reviewed'):
            self.check()

    def test_missing_evidence(self):
        self.add('D6', 'complete')
        self.record['requirements'][0]['evidence'].clear()
        with self.assertRaisesRegex(ValueError, 'mandatory evidence'):
            self.check()


if __name__ == '__main__':
    unittest.main()
