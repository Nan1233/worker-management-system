"""Offline custody preflight only; never grants acceptance or launches binaries."""
import hashlib
import pathlib
import re
import subprocess
import stat
import os

CANDIDATE = '1256c7bf0abe7de9d8a5080e7034a37521d55f26'
TREE = 'cb5026b31341c2d7647d4006681c926148eb4196'
NAMES = ('KTC-Production-Control-Setup.exe', 'KTC-Production-Control.exe')

def verify_checkout(repo):
    def git(*args):
        return subprocess.check_output(['git', '-C', str(repo), *args]).decode().strip()
    if git('rev-parse', 'HEAD') != CANDIDATE or git('rev-parse', 'HEAD:desktop') != TREE or git('status', '--porcelain', '--untracked-files=all'):
        raise ValueError('candidate checkout mismatch')

def reject_reparse(path):
    p = pathlib.Path(path).absolute()
    for part in (p, *p.parents):
        info = part.lstat()
        if part.is_symlink() or getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError('reparse point not allowed')
    return p

def verify_packages(root, manifest):
    # Caller must obtain the manifest independently from an authorized custodian.
    if manifest.get('candidate') != CANDIDATE or manifest.get('tree') != TREE:
        raise ValueError('candidate identity mismatch')
    entries = manifest.get('files', [])
    if len(entries) != 2 or {e.get('name') for e in entries} != set(NAMES):
        raise ValueError('package inventory mismatch')
    root = reject_reparse(root).resolve()
    for e in entries:
        p = root / e['name']
        if p.is_symlink() or not p.is_file() or p.resolve().parent != root:
            raise ValueError('package missing or unsafe')
        reject_reparse(p)
        if p.stat().st_nlink != 1:
            raise ValueError('hardlink not allowed')
        if not re.fullmatch(r'[a-f0-9]{64}', e.get('sha256', '')) or type(e.get('bytes')) is not int or e['bytes'] <= 0:
            raise ValueError('invalid package metadata')
        with p.open('rb') as f:
            before = os.fstat(f.fileno())
            if before.st_nlink != 1 or not stat.S_ISREG(before.st_mode):
                raise ValueError('unsafe open package')
            actual = hashlib.file_digest(f, 'sha256').hexdigest()
            after = os.fstat(f.fileno())
            current = reject_reparse(p).stat()
            if not os.path.samestat(before, current) or (before.st_size, before.st_mtime_ns, before.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns):
                raise ValueError('package changed during verification')
        if actual != e['sha256'] or after.st_size != e['bytes']:
            raise ValueError('package checksum mismatch')
    return {'status': 'CUSTODY_CHECK_ONLY', 'official_acceptance': False, 'distribution_approval': False}

if __name__ == '__main__':
    import json
    import sys
    try:
        print(json.dumps(verify_packages(sys.argv[1], json.loads(pathlib.Path(sys.argv[2]).read_text(encoding='utf-8-sig')))))
    except Exception as exc:
        print('FAIL: ' + str(exc))
        sys.exit(1)
