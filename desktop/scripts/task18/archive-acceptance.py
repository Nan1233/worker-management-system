"""Fail-closed release admission; never builds or publishes production."""
import hashlib
import json
import pathlib
import re
import zipfile

def require(condition, message):
    if not condition:
        raise ValueError(message)

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def admit(entry, metadata, repository):
    require(repository == 'Nan1233/worker-management-system', 'wrong repository')
    require(entry['public_review'] == 'APPROVED' and entry['zero_cost_verified'] is True, 'publication not approved')
    require(re.fullmatch('[0-9a-f]{64}', entry['sha256']), 'invalid digest')
    require(metadata['id'] == entry['artifact_id'] and not metadata['expired'], 'wrong or expired artifact')
    run = metadata['workflow_run']
    require(run['id'] == entry['run'] and run['head_sha'] == entry['source'], 'provenance mismatch')
    require(run['head_branch'] == 'validation/task18-windows-office2016', 'wrong branch')
    require(metadata['size_in_bytes'] == entry['bytes'] and metadata['digest'] == 'sha256:'+entry['sha256'], 'metadata mismatch')
    require(entry.get('reviewed_sha256') == entry['sha256'], 'review not bound to bytes')
    return 'acceptance-task18-'+str(entry['run'])

def verify_archive(path, entry):
    require(path.stat().st_size == entry['bytes'] and digest(path) == entry['sha256'], 'archive hash mismatch')
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        require(len(names) == len(set(names)), 'duplicate entry')
        require(all(not pathlib.PurePosixPath(n).is_absolute() and '..' not in pathlib.PurePosixPath(n).parts and '\\' not in n and ':' not in n for n in names), 'unsafe archive path')
        require(sum(x.file_size for x in archive.infolist()) <= 1024**3, 'oversize archive')
        require(archive.testzip() is None, 'CRC mismatch')
    return names

def existing_asset(assets, name, expected):
    matches = [a for a in assets if a['name'] == name]
    require(len(matches) <= 1, 'duplicate release asset')
    if not matches:
        return False
    require(matches[0]['size'] == expected['bytes'] and matches[0].get('digest') == 'sha256:'+expected['sha256'], 'existing asset mismatch; never overwrite')
    return True
