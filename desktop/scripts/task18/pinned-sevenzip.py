"""Pinned 7-Zip preparation. No upload, no distribution authorization."""
import hashlib
import json
import pathlib
import re
import struct
import subprocess
import sys
import urllib.request
import shutil

LOCK = pathlib.Path(__file__).with_name("sevenzip-lock.json")

def check(path, expected):
    if not path.is_file() or path.is_symlink():
        raise ValueError("missing or linked: " + path.name)
    with path.open("rb") as f:
        actual = hashlib.file_digest(f, "sha256").hexdigest()
    if actual != expected:
        raise ValueError("checksum mismatch: " + path.name)

def architecture(path):
    with path.open("rb") as f:
        if f.read(2) != b"MZ":
            raise ValueError("not PE")
        f.seek(60)
        offset = struct.unpack("<I", f.read(4))[0]
        f.seek(offset)
        if f.read(4) != b"PE\0\0":
            raise ValueError("not PE")
        machine = struct.unpack("<H", f.read(2))[0]
        f.seek(offset + 24)
        magic = struct.unpack("<H", f.read(2))[0]
        if (machine, magic) != (0x8664, 0x20b):
            raise ValueError("architecture mismatch")

def version(output, expected):
    if not re.search(r"(?m)^7-Zip " + re.escape(expected) + r" \(x64\)\s*:", output):
        raise ValueError("binary version mismatch")
    if not re.search(r"(?mi)^\s*\d+\s*:\s*" + re.escape(expected) + r"\s*:.*7z\.dll\s*$", output):
        raise ValueError("DLL version mismatch")

def source_version(header, expected):
    if not re.search(r'(?m)^#define MY_VERSION_NUMBERS "' + re.escape(expected) + r'"\s*$', header):
        raise ValueError("source version mismatch")

def command(args):
    return subprocess.check_output([str(a) for a in args], stderr=subprocess.STDOUT, text=True, timeout=180)

def verify_runtime(root, lock):
    for name, digest in lock["files"].items():
        check(root / name, digest)
    for name in ("7z.exe", "7z.dll"):
        architecture(root / name)
    version(command([root / "7z.exe", "i"]), lock["version"])

def prepare(root, runner, lock):
    if lock["version"] != "26.06" or lock["architecture"] != "x64" or lock["upstream"] != "https://github.com/ip7z/7zip/releases/download/26.06/":
        raise ValueError("unexpected pinned identity")
    verify_runtime(runner, lock)
    root.mkdir(parents=True, exist_ok=False)
    for key in ("installer", "source"):
        entry = lock[key]
        path = root / entry["name"]
        urllib.request.urlretrieve(lock["upstream"] + entry["name"], path)
        check(path, entry["sha256"])
    installed = root / "official"
    # Official installer /S /D= must be last; isolated disposable Windows runner.
    subprocess.run([str(root / lock["installer"]["name"]), "/S", "/D=" + str(installed)], check=True, timeout=180)
    verify_runtime(installed, lock)
    src = root / "source"
    archive = root / lock["source"]["name"]
    exe = installed / "7z.exe"
    command([exe, "t", archive])
    command([exe, "x", archive, "-o" + str(src), "-y"])
    source_version((src / "C/7zVersion.h").read_text(encoding="utf-8-sig"), lock["version"])
    check(src / "DOC/License.txt", lock["source_license_sha256"])
    # Preserve both original license files, without rewriting bytes.
    print("BINARY LICENSE:\n" + (installed / "License.txt").read_text(encoding="utf-8-sig", errors="replace"))
    print("SOURCE LICENSE:\n" + (src / "DOC/License.txt").read_text(encoding="utf-8-sig", errors="replace"))
    print("TASK18_PINNED_7ZIP_PASS")
    
def stage(root, dest, lock):
    verify_runtime(root / "official", lock)
    check(root / lock["installer"]["name"], lock["installer"]["sha256"])
    check(root / lock["source"]["name"], lock["source"]["sha256"])
    source_version((root / "source/C/7zVersion.h").read_text(encoding="utf-8-sig"), lock["version"])
    check(root / "source/DOC/License.txt", lock["source_license_sha256"])
    dest.mkdir(parents=True, exist_ok=False)
    shutil.copy2(root / lock["source"]["name"], dest)
    shutil.copy2(root / "official/License.txt", dest / "binary-License.txt")
    shutil.copy2(root / "source/DOC/License.txt", dest / "source-License.txt")
    shutil.copy2(LOCK, dest / "sevenzip-lock.json")
    check(dest / lock["source"]["name"], lock["source"]["sha256"])
    check(dest / "binary-License.txt", lock["files"]["License.txt"])
    check(dest / "source-License.txt", lock["source_license_sha256"])

if __name__ == "__main__":
    mode, root, other = sys.argv[1:]
    lock = json.loads(LOCK.read_text(encoding="utf-8"))
    if mode == "prepare":
        prepare(pathlib.Path(root), pathlib.Path(other), lock)
    elif mode == "stage":
        stage(pathlib.Path(root), pathlib.Path(other), lock)
    else:
        raise ValueError("unknown mode")
