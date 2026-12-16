"""Validate evidence coverage; never grant official acceptance or distribution.

Impact mode uses an independently supplied, digest-pinned review catalog.
The catalog is a trust input, not an assertion supplied by the closure record.
Legacy records retain their strict identity and evidence-index semantics.
"""
import argparse
import datetime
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


def unchanged(repo, original, target, review=None):
    # Only explicitly reviewed documentation changes may be excluded. The
    # independently pinned catalog must bind the exact Git diff and review.
    # No general docs-directory exemption or record-controlled exclusions.
    if repo is None:
        raise ValueError('trusted Git repository required for inheritance')
    for sha in (original, target):
        if git(repo, 'cat-file', '-t', sha).strip() != b'commit':
            raise ValueError('impact identity is not a commit')
    git(repo, 'merge-base', '--is-ancestor', original, target)
    changes = git(repo, 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', original, target, '--')
    if changes:
        paths = changes.decode('utf-8').rstrip('\0').split('\0')
        allowed = {'docs/TASK18_OFFICE2016_REGISTER.md'}
        # A narrow candidate allowlist is not proof of non-impact. A trusted
        # reviewer must additionally bind the actual diff and give a rationale.
        diff = git(repo, 'diff', '--binary', '--no-ext-diff', '--no-renames', original, target, '--')
        assessment = (review or {}).get('impact_assessment', {})
        if not (set(paths) <= allowed
                and assessment.get('diff_sha256') == hashlib.sha256(diff).hexdigest()
                and assessment.get('changed_paths') == sorted(paths)
                and isinstance(assessment.get('rationale'), str)
                and assessment['rationale'].strip()
                and assessment.get('review_scope') == 'build-and-requirement'):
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


def validate_timestamp(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})', value):
        raise ValueError('invalid evidence timestamp')
    try:
        datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
    except ValueError as exc:
        raise ValueError('invalid evidence timestamp') from exc


def check(root, record, source, package, *, catalog=None, repo=None):
    root = pathlib.Path(root).resolve()
    mode = record.get('version', 1)
    if not hex_id(source, 40) or not (hex_id(package, 64) or (mode == 3 and package is None)):
        raise ValueError('invalid expected identity')
    if record.get('source') != source or record.get('package_sha256') != package:
        raise ValueError('stale source or wrong package')
    rows = record['requirements']
    ids = [r['id'] for r in rows]
    if len(ids) != len(set(ids)) or set(ids) != set(REQUIRED):
        raise ValueError('missing or duplicate requirements')
    mode = record.get('version', 1)
    if mode not in (1, 2, 3):
        raise ValueError('unknown closure contract')
    if mode in (2, 3) and catalog is None:
        raise ValueError('independent trusted catalog required')
    pending = []
    inherited = []
    accepted = []
    historical = []
    missing = {}
    partial = []
    provenance = {}
    for row in rows:
        rid = row['id']
        allowed = {'PASS', 'OPEN', 'BLOCKED', 'FAIL', 'PENDING', 'NOT_RUN'}
        if mode == 3:
            allowed.add('PARTIAL')
        if row.get('status') not in allowed:
            raise ValueError('invalid requirement status')
        if row.get('status') != 'PASS' and not (mode == 3 and row.get('status') == 'PARTIAL'):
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
            if mode == 3:
                # Historical records without timestamps retain their legacy scope.
                scope = e.get('scope', 'target')
                stamp = e.get('timestamp')
                if scope == 'target' or stamp is not None or matches[0].get('timestamp') is not None:
                    validate_timestamp(stamp)
                    if stamp != matches[0].get('timestamp'):
                        raise ValueError('wrong evidence timestamp')
                if e.get('status', 'PASS') != 'PASS' or matches[0].get('status', 'PASS') != 'PASS':
                    raise ValueError('invalid evidence status')
                # Shared artifacts require independent review for each requirement.
                # Their physical provenance must remain consistent across claims.
                key = (e['sha256'], old, e['run_id'], e['job_id'])
                origin = (binary, stamp, e.get('binary_name'), e.get('binary_version'), e.get('environment'))
                if key in provenance and provenance[key] != origin:
                    raise ValueError('conflicting shared evidence provenance')
                provenance[key] = origin
                # Historical claims are separately reviewed and never count
                # toward target component coverage. A historical D6 log may
                # lack retained binary identity, but cannot assert target PASS.
                scope = e.get('scope', 'target')
                if scope not in ('target', 'historical') or matches[0].get('scope', 'target') != scope:
                    raise ValueError('wrong review scope')
                for field in ('binary_name', 'binary_version', 'environment'):
                    if e.get(field) != matches[0].get(field):
                        raise ValueError('wrong binary or environment identity')
                if binding == 'runtime' and (not hex_id(binary, 64) or not all(isinstance(e.get(k), str) and e[k].strip() for k in ('binary_name', 'binary_version', 'environment'))):
                    raise ValueError('runtime binary identity required')
                if scope == 'historical':
                    if rid == 'D6' and matches[0].get('historical_status') == 'HISTORICAL_PASS_LOCK' and old != source:
                        historical.append(dict(requirement=rid, component=component, source=old, run_id=e['run_id'], job_id=e['job_id'], package_sha256=binary, status='HISTORICAL_PASS_LOCK'))
                    elif binding in ('runtime', 'exact-binary') and hex_id(binary, 64):
                        historical.append(dict(requirement=rid, component=component, source=old, run_id=e['run_id'], job_id=e['job_id'], package_sha256=binary, binary_name=e.get('binary_name'), binary_version=e.get('binary_version'), environment=e.get('environment'), status='HISTORICAL_EVIDENCE'))
                    else:
                        raise ValueError('invalid historical evidence scope')
                    continue
                if binding == 'runtime' and (package is None or binary != package):
                    raise ValueError('wrong target runtime package')
                if binding in ('strict', 'exact-binary') and package is None:
                    raise ValueError('target binary identity required; retain OPEN')
            if component in NATIVE and e.get('kind') != 'native':
                raise ValueError('Native evidence required')
            if binding in ('strict', 'exact-binary'):
                if old != source or binary != package:
                    raise ValueError('wrong binary or strict identity')
            else:
                if binding == 'runtime' and not hex_id(binary, 64):
                    raise ValueError('runtime binary identity required')
                if old != source:
                    unchanged(repo, old, source, matches[0] if mode == 3 else None)
                    inherited.append({'requirement': rid, 'component': component, 'source': old, 'run_id': e['run_id']})
            components.add(component)
            if mode == 3:
                accepted.append(dict(requirement=rid, component=component, source=old, run_id=e['run_id'], job_id=e['job_id'], package_sha256=binary))
        if mode == 2 and components != set(POLICY[rid]):
            raise ValueError('missing mandatory component evidence')
        if mode == 3:
            absent = sorted(set(POLICY[rid]) - components)
            if absent:
                missing[rid] = absent
            if absent or package is None or row.get('status') != 'PASS':
                pending.append(rid)
                if components:
                    partial.append(rid)
    return dict(status='OPEN' if pending else 'EVIDENCE_INDEX_COMPLETE_REVIEW_REQUIRED',
                pending=pending, source=source, package_sha256=package,
                official_acceptance=False, inherited=inherited,
                native_acceptance=False, distribution_approval=False,
                accepted_components=accepted, historical=historical, partial=partial,
                missing_components=missing)


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    for k in ('root', 'record', 'source'):
        p.add_argument(k)
    p.add_argument('package', nargs='?', default=None)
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
