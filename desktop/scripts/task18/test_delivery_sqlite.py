import importlib.util
import pathlib
import sqlite3
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('delivery', pathlib.Path(__file__).with_name('verify-delivery.py'))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)
IDENTITY = '12345678-1234-1234-1234-123456789abc'
OTHER = '87654321-4321-4321-4321-cba987654321'

def stamp(revision):
    return f'2026-12-14T02:00:0{revision}.000Z'

def make_db(p, schema=1, revision=2, identity=IDENTITY):
    with sqlite3.connect(p) as db:
        db.executescript(f'''PRAGMA user_version={schema};
        CREATE TABLE acceptance_identity(id TEXT);
        CREATE TABLE synthetic_reports(id INTEGER, output REAL, revision INTEGER, updated_at TEXT);
        CREATE TABLE synthetic_mutations(seq INTEGER, report_id INTEGER, old_output REAL, new_output REAL, old_version TEXT, new_version TEXT);
        CREATE TABLE acceptance_semantics(score REAL, deduction REAL{', migration_tag TEXT' if schema==2 else ''});''')
        db.execute('INSERT INTO acceptance_identity VALUES(?)', (identity,))
        db.execute('INSERT INTO synthetic_reports VALUES(18001,?,?,?)', (190+revision, revision, stamp(revision)))
        for i in range(revision):
            db.execute('INSERT INTO synthetic_mutations VALUES(?,?,?,?,?,?)', (i+1,18001,190+i,191+i,stamp(i),stamp(i+1)))
        db.execute('INSERT INTO acceptance_semantics VALUES(NULL,0'+(",'v2'" if schema==2 else '')+')')
    db.close()
    return dict(schema=schema, revision=revision, identity=identity, sha256=v.digest(p))

class DeliverySQLite(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.p = pathlib.Path(tmp.name).resolve() / 'snapshot.sqlite'
        self.expected = make_db(self.p)

    def mutate(self, sql):
        with sqlite3.connect(self.p) as db:
            db.execute(sql)
        db.close()
        self.expected['sha256'] = v.digest(self.p)

    def reject(self):
        with self.assertRaises(ValueError):
            v.sqlite_snapshot(self.p, self.expected)

    def test_valid(self):
        before = v.digest(self.p)
        audit = v.sqlite_snapshot(self.p, self.expected)
        self.assertEqual(audit['integrity'], 'ok')
        self.assertEqual(audit['count'], 1)
        self.assertEqual(len(audit['mutations']), 2)
        self.assertIsNone(audit['semantics']['score'])
        self.assertEqual(audit['semantics']['deduction'], 0)
        self.assertEqual(v.digest(self.p), before)

    def test_upgrade(self):
        self.p.unlink()
        self.expected = make_db(self.p, 2, 3)
        self.assertEqual(v.sqlite_snapshot(self.p, self.expected)['semantics']['migration_tag'], 'v2')

    def test_wrong_hash(self):
        self.expected['sha256'] = '0'*64
        self.reject()

    def test_identity(self):
        self.expected['identity'] = OTHER
        self.reject()

    def test_schema(self):
        self.mutate('PRAGMA user_version=2')
        self.reject()

    def test_revision(self):
        self.mutate('UPDATE synthetic_reports SET revision=3')
        self.reject()

    def test_duplicate_report(self):
        self.mutate('INSERT INTO synthetic_reports SELECT * FROM synthetic_reports')
        self.reject()

    def test_missing_report(self):
        self.mutate('DELETE FROM synthetic_reports')
        self.reject()

    def test_mutation_history(self):
        self.mutate('UPDATE synthetic_mutations SET new_output=999 WHERE seq=1')
        self.reject()

    def test_null_to_zero(self):
        self.mutate('UPDATE acceptance_semantics SET score=0')
        self.reject()

    def test_zero_to_null(self):
        self.mutate('UPDATE acceptance_semantics SET deduction=NULL')
        self.reject()

    def test_corrupt(self):
        self.p.write_bytes(b'not a database')
        self.expected['sha256'] = v.digest(self.p)
        self.reject()

    def test_sidecar(self):
        pathlib.Path(str(self.p)+'-wal').touch()
        self.reject()

if __name__ == '__main__':
    unittest.main()
