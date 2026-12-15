"""Collect runtime evidence only from explicitly trusted build inputs, not extracted unknown binaries."""
import hashlib,json,pathlib,re,subprocess,os

def require(ok,msg):
    if not ok:raise ValueError(msg)
def sha(path):
    with path.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def check_context(source,run,layer,relative):
    require(re.fullmatch("[a-f0-9]{40}",source) and str(run).isdigit(),"invalid provenance")
    require(isinstance(layer,str) and bool(layer),"missing layer")
    p=pathlib.PurePosixPath(relative)
    require(not p.is_absolute() and ".." not in p.parts and "\\" not in relative and ":" not in relative and bool(p.parts),"invalid relative binary path")
def collect(binary,expected_sha,kind,source,run,layer,relative):
    check_context(source,run,layer,relative)
    binary=pathlib.Path(binary).resolve(strict=True)
    require(sha(binary)==expected_sha,"trusted binary checksum mismatch")
    args={"node":["-p","JSON.stringify({node:process.versions.node})"],"python":["-I","-S","-c","import sys,json;print(json.dumps({'python':'.'.join(map(str,sys.version_info[:3]))}))"]}
    require(kind in args,"unsupported executable probe")
    env=dict(os.environ)
    for k in ("NODE_OPTIONS","NODE_PATH","PYTHONPATH","PYTHONHOME"):env.pop(k,None)
    result=subprocess.run([str(binary),*args[kind]],capture_output=True,text=True,check=True,timeout=30,env=env,cwd=binary.parent)
    versions=json.loads(result.stdout)
    require(set(versions)=={kind} and re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][\w.-]+)?",versions[kind]),"invalid runtime version")
    require(sha(binary)==expected_sha,"binary changed during probe")
    return dict(source=source,run=str(run),layer=layer,path=relative,sha256=expected_sha,versions=versions,method="trusted-build-runtime-probe",status="verified")

def electron_identity(identity,expected_sha,source,run,layer,relative):
    """Consume trusted same-build packaged-main evidence, never package-supplied claims."""
    check_context(source,run,layer,relative)
    require(identity.get("source")==source and identity.get("run")==str(run),"Electron provenance mismatch")
    require(identity.get("exeSha256")==expected_sha and re.fullmatch("[a-f0-9]{64}",expected_sha),"Electron checksum mismatch")
    require(identity.get("packaged") is True and identity.get("method")=="packaged-main-process.versions","untrusted Electron identity")
    versions=identity.get("runtimeVersions",{})
    require(set(versions)=={"electron","chrome","node","sqlite"} and all(isinstance(v,str) and re.fullmatch(r"\d+(?:\.\d+){1,3}(?:[-+][\w.-]+)?",v) for v in versions.values()),"incomplete Electron versions")
    return dict(source=source,run=str(run),layer=layer,path=relative,sha256=expected_sha,versions=versions,method=identity["method"],status="verified")
