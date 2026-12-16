"""D6 two-stage same-run technical review; never an external authenticity grant."""
import argparse,hashlib,importlib.util,json,pathlib,re,tempfile,os,sys
HERE=pathlib.Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
v=load("verify-standard-sbom");s=load("package-sbom");e=load("export-cyclonedx")
def require(ok,message):
    if not ok:raise ValueError(message)
def read(path):return v.parse(pathlib.Path(path).read_bytes())
def write(path,obj):path.write_bytes(v.canonical(obj))
def binding(root,record,source,run):
    require(set(record)=={"source","run","expected_root","scope"} and record["scope"]=="same-run-build-custody","invalid build custody record")
    require(record["source"]==source and record["run"]==run,"build custody provenance mismatch")
    require(re.fullmatch("[a-f0-9]{40}",source) and re.fullmatch("[0-9]+",run),"invalid source/run")
    actual=v.enumerate_tree(root)
    require(actual and actual=={p:tuple(row) for p,row in record["expected_root"].items()},"build custody root mismatch")
    return actual
# Fixed diagnostic vocabulary only. Never serialize exception text, paths or metadata.
def prepare_reason(exc):
    message=str(exc)
    if isinstance(exc,ValueError):
        for prefix,code in (
            ("npm lock version/name mismatch","NPM_LOCK"),
            ("unverified npm alias","NPM_ALIAS"),
            ("missing package name","NPM_NAME"),
            ("invalid npm version","NPM_VERSION"),
            ("logical component metadata conflict","COMPONENT_CONFLICT"),
            ("duplicate component","DUPLICATE_ID"),
            ("duplicate physical file","DUPLICATE_ID"),
            ("duplicate mapping","DUPLICATE_ID"),
            ("component file evidence mismatch","OWNERSHIP"),
            ("component evidence checksum mismatch","OWNERSHIP"),
            ("component without","OWNERSHIP"),
            ("file without component","OWNERSHIP"),
            ("runtime","RUNTIME"),
            ("Electron","RUNTIME"),
            ("native","RUNTIME"),
            ("invalid native","RUNTIME"),
            ("invalid unresolved native","RUNTIME"),
            ("unsupported runtime","RUNTIME"),
            ("unused runtime","RUNTIME"),
            ("invalid version schema","RUNTIME"),
            ("invalid runtime","RUNTIME"),
            ("7-Zip digest mismatch","PIN"),
            ("invalid 7-Zip lock","PIN"),
            ("aggregate inventory limit","LIMIT"),
            ("inventory limit","LIMIT"),
            ("unsafe","PATH"),
            ("linked","PATH"),
            ("nonregular","PATH"),
            ("CycloneDX schema validation failed","SCHEMA"),
            ("schema","SCHEMA"),
            ("build custody","CUSTODY"),
            ("root changed","CUSTODY"),
            ("ASAR","ARCHIVE"),
            ("ZIP","ARCHIVE"),
            ("GUI resource","ARCHIVE"),
            ("unpacked","ARCHIVE"),
        ):
            if message.startswith(prefix):return code
        return "VALUE"
    if isinstance(exc,OSError):return "IO"
    if isinstance(exc,KeyError):return "KEY"
    if isinstance(exc,TypeError):return "TYPE"
    if isinstance(exc,MemoryError):return "MEMORY"
    return "OTHER"

def prepare(root,out,source,run,tool,schemas,custody,runtime,lock,diagnostic=None):
    state=["PATH"]
    try:
        return _prepare(root,out,source,run,tool,schemas,custody,runtime,lock,lambda value: state.__setitem__(0,value))
    except Exception as exc:
        if diagnostic is not None:
            pathlib.Path(diagnostic).write_text("D6_PREPARE_"+state[0]+"_"+prepare_reason(exc),encoding="ascii")
        raise

def _prepare(root,out,source,run,tool,schemas,custody,runtime,lock,mark):
    root=pathlib.Path(root).resolve();out=pathlib.Path(out).resolve()
    require(not out.is_relative_to(root) and not out.exists(),"unsafe or existing staging output")
    mark("CUSTODY")
    root_rows=binding(root,custody,source,run)
    mark("DISCOVERY")
    # Enumerate independently before the generator; no build/classify call
    # supplies the expected file list. Archive readers are shared primitives.
    with tempfile.TemporaryDirectory() as tmp:
        actual,refs,resources,metadata=v.discover(root,tool,pathlib.Path(tmp))
    require(actual["bundle"]==root_rows,"root changed during independent discovery")
    mark("GENERATOR")
    inv=s.build(root,source,run,tool,npm_lock=lock,runtime_evidence=runtime)
    mark("PROJECTION")
    ib=v.canonical(inv);bom=e.export(inv,ib)
    mark("SCHEMA")
    v.schema.validate(bom,schemas)
    mark("REBIND")
    require(binding(root,custody,source,run)==root_rows,"build custody changed")
    mark("STAGING")
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage=pathlib.Path(tmp)/"stage";stage.mkdir()
        (stage/"exact-inventory.json").write_bytes(ib)
        write(stage/"sbom.cdx.json",bom)
        write(stage/"independent-expected.json",actual)
        write(stage/"stage-binding.json",dict(source=source,run=run,custody_sha256=v.sha(v.canonical(custody)),expected_sha256=v.sha(v.canonical(actual)),runtime_sha256=v.sha(v.canonical(runtime)),lock_sha256=v.sha(v.canonical(lock)),scope="STAGED_NOT_VERIFIED"))
        stage.rename(out)
def review(root,stage,tool,schemas,custody,runtime,lock):
    root=pathlib.Path(root).resolve();stage=pathlib.Path(stage).resolve()
    require(not stage.is_relative_to(root),"unsafe review directory")
    result_path=stage/"verification-manifest.json"
    require(not result_path.exists() and not (stage/"technical-review.json").exists(),"review already exists")
    record=read(stage/"stage-binding.json")
    require(record["scope"]=="STAGED_NOT_VERIFIED","invalid stage scope")
    source=record["source"];run=record["run"]
    require(record["custody_sha256"]==v.sha(v.canonical(custody)) and record["runtime_sha256"]==v.sha(v.canonical(runtime)) and record["lock_sha256"]==v.sha(v.canonical(lock)),"external input changed")
    root_rows=binding(root,custody,source,run)
    expected_bytes=(stage/"independent-expected.json").read_bytes()
    require(v.sha(expected_bytes)==record["expected_sha256"],"staged expected inventory changed")
    expected=v.parse(expected_bytes)
    # Rediscover rather than trusting the staging record or generated documents.
    with tempfile.TemporaryDirectory() as tmp:
        actual,refs,resources,metadata=v.discover(root,tool,pathlib.Path(tmp))
    require(v.canonical(actual)==v.canonical(expected) and actual["bundle"]==root_rows,"independent discovery mismatch")
    ib=(stage/"exact-inventory.json").read_bytes();bb=(stage/"sbom.cdx.json").read_bytes()
    trust=dict(source=source,run=run,inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_files=expected)
    verified=v.verify(root,ib,bb,trust,schemas,tool,runtime,lock)
    # The hashes are approved only by this same-run automated technical review,
    # not by an external human signer or a distribution authority.
    verified.update(trust_scope="SAME_RUN_TECHNICAL_ONLY",external_authenticity="NOT_ASSESSED",artifact_retention="NOT_AUTHORIZED")
    require(binding(root,custody,source,run)==root_rows,"root changed during verification")
    review_record=dict(scope="SAME_RUN_TECHNICAL_ONLY",source=source,run=run,inventory_sha256=v.sha(ib),sbom_sha256=v.sha(bb),expected_sha256=v.sha(expected_bytes),custody_sha256=record["custody_sha256"],runtime_sha256=record["runtime_sha256"],lock_sha256=record["lock_sha256"],external_authenticity="NOT_ASSESSED",distribution_approval=False)
    write(stage/"technical-review.json",review_record)
    try:
        write(stage/"verification-manifest.tmp",verified)
        (stage/"verification-manifest.tmp").rename(result_path)
    except BaseException:
        (stage/"verification-manifest.tmp").unlink(missing_ok=True)
        (stage/"technical-review.json").unlink(missing_ok=True)
        raise
    return dict(status=verified["status"],scope=verified["trust_scope"],source=source,run=run,files=verified["files"],components=verified["components"],inventory_sha256=verified["inventory_sha256"],sbom_sha256=verified["sbom_sha256"],manifest_sha256=s.pe.sha(result_path),expected_sha256=review_record["expected_sha256"],runtime_sha256=record["runtime_sha256"],lock_sha256=record["lock_sha256"],external_authenticity="NOT_ASSESSED",distribution_approval=False)
def main():
    p=argparse.ArgumentParser()
    p.add_argument("phase",choices=["prepare","review"])
    for n in ("root","stage","schemas","custody","runtime","lock"):p.add_argument(n)
    p.add_argument("--tool");p.add_argument("--prepare-diagnostic")
    a=p.parse_args()
    try:
        custody=read(a.custody);runtime=read(a.runtime);lock=read(a.lock)
    except Exception as exc:
        if a.phase=="prepare" and a.prepare_diagnostic:
            pathlib.Path(a.prepare_diagnostic).write_text("D6_PREPARE_INPUT_"+prepare_reason(exc),encoding="ascii")
        raise
    if a.phase=="prepare":
        prepare(a.root,a.stage,custody["source"],custody["run"],a.tool,a.schemas,custody,runtime,lock,diagnostic=a.prepare_diagnostic)
        print("D6_STAGE_NOT_VERIFIED")
    else:print(json.dumps(review(a.root,a.stage,a.tool,a.schemas,custody,runtime,lock),sort_keys=True))
if __name__=="__main__":main()
