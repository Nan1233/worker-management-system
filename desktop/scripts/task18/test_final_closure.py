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
                 package_sha256=binary or self.package, run_id=run, job_id=run+100, kind=kind, timestamp='2026-12-16T00:00:00Z')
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

    def partial_mode(self):
        self.record['version'] = 3
        self.package = None
        self.record['package_sha256'] = None

    def partial_row(self, rid):
        next(r for r in self.record['requirements'] if r['id'] == rid)['status'] = 'PARTIAL'

    def test_partial_no_package(self):
        self.partial_mode()
        result = self.check()
        self.assertEqual(len(result['pending']), 16)
        self.assertEqual(result['status'], 'OPEN')

    def test_source_component_no_binary(self):
        self.partial_mode()
        self.add('OF-09', 'local-recovery')
        self.partial_row('OF-09')
        result = self.check()
        self.assertEqual(result['partial'], ['OF-09'])
        self.assertEqual(result['missing_components']['OF-09'], ['nas-smb'])
        self.assertEqual(len(result['accepted_components']), 1)
        self.assertIsNone(result['accepted_components'][0]['package_sha256'])

    def test_exact_binary_missing(self):
        self.partial_mode()
        self.add('D6', 'complete')
        with self.assertRaisesRegex(ValueError, 'target binary identity'):
            self.check()

    def test_historical_d6_separate(self):
        self.partial_mode()
        e = self.add('D6', 'complete', source=self.old)
        e['scope'] = 'historical'
        self.catalog['entries'][0].update(scope='historical', historical_status='HISTORICAL_PASS_LOCK')
        self.partial_row('D6')
        result = self.check()
        self.assertEqual(result['historical'][0]['status'], 'HISTORICAL_PASS_LOCK')
        self.assertIn('D6', result['pending'])
        self.assertEqual(result['accepted_components'], [])
        e['scope'] = 'target'
        with self.assertRaisesRegex(ValueError, 'review scope'):
            self.check()

    def test_runtime_binary_binding(self):
        self.partial_mode()
        e = self.add('OF-08', 'ipc', binary='c'*64)
        e.update(binary_name='Setup.exe', binary_version='1.9.26', environment='Windows fixture')
        self.catalog['entries'][0].update(e)
        self.partial_row('OF-08')
        with self.assertRaisesRegex(ValueError, 'target runtime package'):
            self.check()
        e['binary_name'] = 'Portable.exe'
        with self.assertRaisesRegex(ValueError, 'wrong binary or environment'):
            self.check()

    def test_reviewed_documentation_diff(self):
        import hashlib
        self.partial_mode()
        d = self.repo / 'docs'
        d.mkdir()
        (d / 'TASK18_OFFICE2016_REGISTER.md').write_text('review notes')
        self.git('add', '.')
        self.git('commit', '-qm', 'docs')
        self.source = self.git('rev-parse', 'HEAD')
        self.record['source'] = self.source
        self.add('OF-09', 'local-recovery', source=self.old)
        self.partial_row('OF-09')
        with self.assertRaisesRegex(ValueError, 'affected evidence'):
            self.check()
        diff = c.git(self.repo, 'diff', '--binary', '--no-ext-diff', '--no-renames', self.old, self.source, '--')
        self.catalog['entries'][0]['impact_assessment'] = dict(diff_sha256=hashlib.sha256(diff).hexdigest(), changed_paths=['docs/TASK18_OFFICE2016_REGISTER.md'], rationale='Fixture repository has no build inputs from docs.', review_scope='build-and-requirement')
        self.assertEqual(self.check()['partial'], ['OF-09'])

    def test_partial_unreviewed(self):
        self.partial_mode()
        self.add('OF-09', 'local-recovery')
        self.partial_row('OF-09')
        self.catalog['entries'].clear()
        with self.assertRaisesRegex(ValueError, 'independently reviewed'):
            self.check()

    def test_partial_synthetic_native(self):
        self.partial_mode()
        e = self.add('OF-01', 'native-excel', binary='c'*64)
        e.update(binary_name='Setup.exe', binary_version='1', environment='Windows fixture')
        self.catalog['entries'][0].update(e)
        self.partial_row('OF-01')
        with self.assertRaisesRegex(ValueError, 'target runtime package'):
            self.check()

    def test_v3_target_guards(self):
        self.record['version'] = 3
        e = self.add('OF-01', 'native-excel', kind='native')
        e.update(binary_name='Setup.exe', binary_version='1', environment='Windows fixture')
        self.catalog['entries'][0].update(e)
        self.assertNotIn('OF-01', self.check()['pending'])
        e['timestamp'] = 'invalid'
        with self.assertRaisesRegex(ValueError, 'timestamp'):
            self.check()
        e['timestamp'] = '2026-12-16T00:00:01Z'
        with self.assertRaisesRegex(ValueError, 'timestamp'):
            self.check()
        e['timestamp'] = self.catalog['entries'][0]['timestamp']
        e['status'] = 'FAIL'
        with self.assertRaisesRegex(ValueError, 'evidence status'):
            self.check()
        del e['status']
        shared = self.add('OF-02', 'native-excel', kind='native')
        shared.update(e)
        self.catalog['entries'][-1].update(shared)
        self.assertNotIn('OF-02', self.check()['pending'])
        shared['environment'] = 'different'
        self.catalog['entries'][-1].update(shared)
        with self.assertRaisesRegex(ValueError, 'conflicting shared'):
            self.check()


if __name__ == '__main__':
    unittest.main()
