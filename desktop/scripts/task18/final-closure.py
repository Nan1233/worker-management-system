"""Validate evidence coverage; never grant official acceptance or distribution.

Impact mode uses an independently supplied, digest-pinned review catalog.
The catalog is a trust input, not an assertion supplied by the closure record.
Legacy records retain their strict identity and evidence-index semantics.
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess

REQUIRED = ('D6', 'D7', 'E', 'F', 'G', 'H', *(f'OF-{i:02}' for i in range(1, 11)))
# Each component is mandatory in impact mode. Unknown requirements remain strict.
POLICY = {k: {'complete': 'strict'} for k in REQUIRED}
POLICY['D6'] = {'complete': 'exact-binary'}
for i in range(1, 8):
    POLICY[f'OF-{i:02}'] = {'native-excel': 'runtime'}
POLICY['OF-08'] = {'ipc': 'runtime', 'native-desktop': 'runtime'}
POLICY['OF-09'] = {'local-recovery': 'source', 'nas-smb': 'runtime'}
POLICY['OF-10'] = {'upgrade-rollback': 'runtime', 'checksum-signing': 'exact-binary'}
NATIVE = {'native-excel', 'native-desktop', 'nas-smb', 'upgrade-rollback'}


def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def hex_id(value, length):
    return isinstance(value, str) and re.fullmatch(f'[a-f0-9]{{{length}}}', value) is not None


def evidence_path(root, e):
    name = e['path']
    rel = pathlib.PurePosixPath(name)
    if rel.is_absolute() or not rel.parts or '..' in rel.parts or '\\' in name or ':' in name:
        raise ValueError('unsafe evidence path')
    p = root.joinpath(*rel.parts)
    if (not p.is_file() or not p.resolve().is_relative_to(root)
            or any(x.is_symlink() for x in (p, *p.parents) if x != root and root in x.parents)
            or digest(p) != e['sha256']):
        raise ValueError('evidence checksum mismatch')
    return p


def git(repo, *args):
    try:
        return subprocess.check_output(['git', '-C', str(repo), *args], stderr=subprocess.PIPE)
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ValueError('impact Git verification failed') from exc


def unchanged(repo, original, target):
    # Conservative default: only documentation outside the implementation may
    # differ. No caller-controlled path exclusions or claimed dependency lists.
    # Even docs can be build inputs, so only the two acceptance registers and
    # evidence directory are NOT exempted: require the entire tree unchanged.
    # This intentionally rejects other changes until independently reviewed.
    if repo is None:
        raise ValueError('trusted Git repository required for inheritance')
    for sha in (original, target):
        if git(repo, 'cat-file', '-t', sha).strip() != b'commit':
            raise ValueError('impact identity is not a commit')
    git(repo, 'merge-base', '--is-ancestor', original, target)
    changes = git(repo, 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', original, target, '--')
    if changes:
        raise ValueError('affected evidence requires revalidation')


def load_catalog(path, expected_digest):
    if not hex_id(expected_digest, 64):
        raise ValueError('invalid trusted catalog checksum')
    raw = pathlib.Path(path).read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected_digest:
        raise ValueError('trusted catalog checksum mismatch')
    catalog = json.loads(raw)
    if catalog.get('version') != 1 or not isinstance(catalog.get('entries'), list):
        raise ValueError('invalid trusted catalog')
    return catalog


def check(root, record, source, package, *, catalog=None, repo=None):
    root = pathlib.Path(root).resolve()
    if not hex_id(source, 40) or not hex_id(package, 64):
        raise ValueError('invalid expected identity')
    if record.get('source') != source or record.get('package_sha256') != package:
        raise ValueError('stale source or wrong package')
    rows = record['requirements']
    ids = [r['id'] for r in rows]
    if len(ids) != len(set(ids)) or set(ids) != set(REQUIRED):
        raise ValueError('missing or duplicate requirements')
    mode = record.get('version', 1)
    if mode not in (1, 2):
        raise ValueError('unknown closure contract')
    if mode == 2 and catalog is None:
        raise ValueError('independent trusted catalog required')
    pending = []
    inherited = []
    for row in rows:
        rid = row['id']
        if row.get('status') != 'PASS':
            pending.append(rid)
            continue
        if row.get('source') != source or row.get('package_sha256') != package:
            raise ValueError('stale requirement identity')
        evidence = row.get('evidence')
        if not isinstance(evidence, list) or not evidence:
            raise ValueError('missing mandatory evidence')
        components = set()
        seen = set()
        for e in evidence:
            evidence_path(root, e)
            if mode == 1:
                continue
            component = e.get('component')
            binding = POLICY[rid].get(component)
            if binding is None or e.get('binding') != binding:
                raise ValueError('unknown component or classification downgrade')
            old = e.get('source')
            binary = e.get('package_sha256')
            if not hex_id(old, 40) or (binary is not None and not hex_id(binary, 64)):
                raise ValueError('invalid original evidence identity')
            for key in ('run_id', 'job_id'):
                if type(e.get(key)) is not int or e[key] <= 0:
                    raise ValueError('invalid run/job identity')
            identity = (component, e['path'], e['sha256'], old, e['run_id'], e['job_id'])
            if identity in seen:
                raise ValueError('duplicate evidence')
            seen.add(identity)
            fields = ('component', 'binding', 'path', 'sha256', 'source', 'package_sha256', 'run_id', 'job_id', 'kind')
            matches = [a for a in catalog['entries'] if a.get('requirement') == rid
                       and all(a.get(k) == e.get(k) for k in fields)
                       and a.get('target_source') == source and a.get('target_package_sha256') == package]
            if len(matches) != 1:
                raise ValueError('missing or ambiguous independently reviewed evidence')
            if component in NATIVE and e.get('kind') != 'native':
                raise ValueError('Native evidence required')
            if binding in ('strict', 'exact-binary'):
                if old != source or binary != package:
                    raise ValueError('wrong binary or strict identity')
            else:
                if binding == 'runtime' and not hex_id(binary, 64):
                    raise ValueError('runtime binary identity required')
                if old != source:
                    unchanged(repo, old, source)
                    inherited.append({'requirement': rid, 'component': component, 'source': old, 'run_id': e['run_id']})
            components.add(component)
        if mode == 2 and components != set(POLICY[rid]):
            raise ValueError('missing mandatory component evidence')
    return dict(status='OPEN' if pending else 'EVIDENCE_INDEX_COMPLETE_REVIEW_REQUIRED',
                pending=pending, source=source, package_sha256=package,
                official_acceptance=False, inherited=inherited,
                native_acceptance=False, distribution_approval=False)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for k in ('root', 'record', 'source', 'package'):
        p.add_argument(k)
    p.add_argument('--trusted-catalog')
    p.add_argument('--trusted-catalog-sha256')
    p.add_argument('--repo')
    a = p.parse_args()
    if bool(a.trusted_catalog) != bool(a.trusted_catalog_sha256):
        p.error('catalog and independent checksum must be supplied together')
    catalog = load_catalog(a.trusted_catalog, a.trusted_catalog_sha256) if a.trusted_catalog else None
    result = check(a.root, json.loads(pathlib.Path(a.record).read_text(encoding='utf-8-sig')),
                   a.source, a.package, catalog=catalog, repo=a.repo)
    print(json.dumps(result))
    raise SystemExit(2 if result['pending'] else 0)
