"""Capture actual D6 inputs from trusted same-run staging; no archive binary execution."""
import argparse,json,os,pathlib,re,tempfile,subprocess
import importlib.util
HERE=pathlib.Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
v=load("verify-standard-sbom");s=load("package-sbom");c=load("collect-runtime-evidence")
def require(ok,msg):
    if not ok:raise ValueError(msg)
def read(path):return v.parse(path.read_text(encoding="utf-8-sig"))
def write(path,obj):path.write_bytes(v.canonical(obj))
def locate_app(actual,outer,expected):
    candidates=[]
    for layer,rows in actual.items():
        if layer!=outer and not layer.startswith(outer+"!/"):continue
        for p,value in rows.items():
            if pathlib.PurePosixPath(p).name.casefold()=="ktc task18 acceptance.exe":
                candidates.append((layer,p,value))
    require(len(candidates)==1,"missing or ambiguous Electron anchor")
    layer,path,value=candidates[0];prefix=path.rpartition("/")[0]
    prefix=prefix+"/" if prefix else ""
    require(bool(expected),"empty trusted build application tree")
    for p,row in expected.items():
        require(actual[layer].get(prefix+p)==tuple(row),"extracted application differs from trusted build tree")
    return layer,path,value[1]
def bind_electron(actual,outer,expected,proof,build,source,run):
    layer,path,digest=locate_app(actual,outer,expected)
    require(proof.get("version")==build["version"] and proof.get("schema")==build["schema"] and proof.get("profile")=="acceptance" and proof.get("ready") is True,"Electron build identity mismatch")
    kind="portable" if "portable" in outer.lower() else "setup"
    require(proof.get("kind")==kind,"Electron package kind mismatch")
    if kind=="portable":require(proof.get("portableSha256","").lower()==build["sha256"].lower(),"portable outer proof mismatch")
    return layer,path,c.electron_identity(proof,digest,source,run,layer,path)
def bound_runner(runtime_source,payload_row,kind,source,run,layer,relative):
    runtime_source=pathlib.Path(runtime_source).resolve(strict=True)
    digest=s.pe.sha(runtime_source)
    require(tuple(payload_row)==(runtime_source.stat().st_size,digest),"bundled runtime does not match trusted runner binary")
    return c.collect(runtime_source,digest,kind,source,run,layer,relative)
def native_claim(path,digest,source,run,layer,relative,cache):
    if digest in cache:
        require(s.pe.sha(path)==digest,"native cache checksum mismatch")
        return dict(cache[digest],layer=layer,path=relative)
    try:claim=c.native_metadata(path,digest,source,run,layer,relative)
    except ValueError as exc:
        # Missing/invalid PE resource is an explicit unresolved identity, never
        # a version assertion. A checksum or provenance error stays fatal.
        require(str(exc).startswith("invalid PE"),"native metadata validation failed")
        require(s.pe.sha(path)==digest,"native binary changed")
        claim=dict(source=source,run=run,layer=layer,path=relative,sha256=digest,versions={},method="windows-pe-file-version",status="unresolved",reason="Invalid PE header; native version not established",upstream_verified=False)
    cache[digest]=claim
    return claim
def production_layout(desktop,lock):
    """Derive destination/origin from the pinned builder, not from extracted package claims."""
    require("ktc_production_layout" not in lock,"unexpected production layout in source lock")
    script=r"""
const fs=require('fs'),path=require('path');
const root=process.cwd(),lock=JSON.parse(fs.readFileSync('package-lock.json','utf8'));
const builder=JSON.parse(fs.readFileSync('node_modules/app-builder-lib/package.json','utf8'));
if(builder.version!==lock.packages['node_modules/app-builder-lib'].version)throw Error('collector pin mismatch');
const {NpmNodeModulesCollector}=require('./node_modules/app-builder-lib/out/node-module-collector/npmNodeModulesCollector');
const {TmpDir}=require('temp-file');
(async()=>{const temp=new TmpDir();try{
 const collector=new NpmNodeModulesCollector(root,temp);
 const result=await collector.getNodeModules({packageName:lock.packages[''].name,archFilter:{cpu:'x64',os:process.platform==='win32'?'win32':'linux'}});
 const modules=Array.isArray(result)?result:result.nodeModules;
 if(!Array.isArray(modules)||!modules.length)throw Error('collector returned no modules');
 const rows=[];
 function visit(items,parent){for(const m of items){if(m.excluded)continue;const dest=parent+'node_modules/'+m.name;
 const origin=path.relative(root,m.dir).split(path.sep).join('/');
 const doc=JSON.parse(fs.readFileSync(path.join(m.dir,'package.json'),'utf8'));
 if(!lock.packages[origin])throw Error('collector origin not in lock');
 rows.push({dest,origin,name:doc.name,version:doc.version});
 visit(m.dependencies||[],dest+'/');}}
 visit(modules,'');fs.writeFileSync(process.argv[1],JSON.stringify(rows));
 }finally{await temp.cleanup()}})().catch(e=>{console.error(e);process.exitCode=1});
"""
    with tempfile.TemporaryDirectory() as tmp:
        output=pathlib.Path(tmp)/"collector.json"
        subprocess.run(["node","-e",script,str(output)],cwd=desktop,check=True,capture_output=True,text=True)
        rows=read(output)
    require(isinstance(rows,list) and rows,"empty production collector layout")
    result={}
    for row in rows:
        require(set(row)=={"dest","origin","name","version"},"invalid collector row")
        dest,origin=row["dest"],row["origin"]
        require(s.safe.safe_name(dest) and s.safe.safe_name(origin) and dest.startswith("node_modules/") and origin.startswith("node_modules/"),"invalid collector path")
        require(dest not in result,"duplicate collector destination")
        locked=lock["packages"].get(origin)
        require(locked is not None and row["version"]==locked.get("version") and row["name"]==locked.get("name",origin.rsplit("node_modules/",1)[1]) and dest.rsplit("node_modules/",1)[1]==origin.rsplit("node_modules/",1)[1],"collector origin identity mismatch")
        result[dest]=dict(origin=origin,name=row["name"],version=row["version"])
    return result

def bind_production_layer(layout,rows,docs,prefix=""):
    # This tree was independently matched to win-unpacked by locate_app.
    result={}
    for dest,identity in layout.items():
        folder=prefix+"resources/app/"+dest
        path=folder+"/package.json"
        require(path in docs and path in rows,"missing production destination")
        doc=docs[path]
        require(doc.get("name")==identity["name"] and doc.get("version")==identity["version"],"production destination identity mismatch")
        result[folder]=dict(identity,sha256=rows[path][1])
    return result

def capture(root,desktop,gui,tool,out,source,run,node,python):
    root=pathlib.Path(root).resolve();desktop=pathlib.Path(desktop).resolve();gui=pathlib.Path(gui).resolve();tool=pathlib.Path(tool).resolve()
    out=pathlib.Path(out).resolve()
    require(not out.exists() and not out.is_relative_to(root),"unsafe or existing D6 input directory")
    require(re.fullmatch("[a-f0-9]{40}",source) and re.fullmatch("[0-9]+",run),"invalid actual provenance")
    require(subprocess.check_output(["git","-C",str(desktop),"rev-parse","HEAD"],text=True).strip()==source,"build checkout mismatch")
    pin=read(HERE/"sevenzip-lock.json")
    for p in ("7z.exe","7z.dll","License.txt"):
        require(s.pe.sha(tool.parent/p)==pin["files"][p],"trusted archive tool pin mismatch")
    require(tool.name.lower()=="7z.exe","unexpected archive tool")
    expected_names={"1.9.26/KTC-Task18-Setup.exe","1.9.26/KTC-Task18-Portable.exe","1.9.27/KTC-Task18-Setup.exe"}
    evidence=desktop/"task18-packaged-evidence"
    build=read(evidence/"build-manifest.json");result=read(evidence/"results.json")
    delivery=read(root/"delivery-manifest.json")
    require(build["sha"]==result["source"]==delivery["source"]==source and result["status"]=="PASS" and str(delivery["run"])==run,"same-run build acceptance mismatch")
    require({x["name"] for x in build["files"]}==expected_names and len(build["files"])==3 and delivery["files"]==build["files"],"unexpected build artifact set")
    root_rows=v.enumerate_tree(root)
    for x in build["files"]:
        require(root_rows.get(x["name"])==(x["size"],x["sha256"].lower()),"outer package hash mismatch")
    require(root_rows.get("KTC-Task18-Acceptance.exe")== (gui.joinpath("KTC-Task18-Acceptance.exe").stat().st_size,s.pe.sha(gui/"KTC-Task18-Acceptance.exe")),"GUI same-run binary mismatch")
    for name,digest in {"licenses/7-Zip/7z2606-src.7z":pin["source"]["sha256"],"licenses/7-Zip/binary-License.txt":pin["files"]["License.txt"],"licenses/7-Zip/source-License.txt":pin["source_license_sha256"]}.items():
        require(root_rows.get(name,(None,None))[1]==digest,"corresponding source/notice pin mismatch")
    claims={};cache={}
    def observe(base,layer,rows,kind):
        if kind=="source":return
        for p,(size,digest) in rows.items():
            if pathlib.PurePosixPath(p).suffix.lower() in (".dll",".node",".pyd"):
                claims.setdefault(layer,{})[p]=native_claim(base/p,digest,source,run,layer,p,cache)
    with tempfile.TemporaryDirectory() as tmp:
        actual,refs,resources,metadata=v.discover(root,str(tool),pathlib.Path(tmp),on_layer=observe)
    require(actual["bundle"]==root_rows,"actual root changed")
    gui_layer="KTC-Task18-Acceptance.exe!/payload.zip"
    require(gui_layer in resources and resources[gui_layer]["embedded_sha256"]==s.pe.sha(gui/"payload.zip"),"pre-embed payload mismatch")
    require(actual[gui_layer]==v.enumerate_tree(gui/"payload"),"embedded payload differs from trusted staging tree")
    for kind,runtime_source in (("node",node),("python",python)):
        p="runtime/"+kind+".exe"
        claims.setdefault(gui_layer,{})[p]=bound_runner(runtime_source,actual[gui_layer][p],kind,source,run,gui_layer,p)
    lock=read(desktop/"package-lock.json")
    require(isinstance(lock.get("packages"),dict),"trusted npm lock missing package inventory")
    layout=production_layout(desktop,lock)
    production_layers={}
    versions={}
    for x in build["files"]:
        outer=x["name"];phase="portable-initial" if "Portable" in outer else "setup-upgrade" if x["version"]=="1.9.27" else "setup-initial"
        proof=read(evidence/phase/"runtime-identity.json")
        expected=v.enumerate_tree(desktop/"release-task18"/x["version"]/"win-unpacked")
        layer,path,claim=bind_electron(actual,outer,expected,proof,x,source,run)
        claims.setdefault(layer,{})[path]=claim
        versions[outer]=claim["versions"]
        prefix=path.rpartition("/")[0]
        require(layer not in production_layers,"duplicate production application layer")
        production_layers[layer]=bind_production_layer(layout,actual[layer],metadata[layer],prefix+"/" if prefix else "")
    require(root_rows==v.enumerate_tree(root),"root changed after actual collection")
    custody=dict(source=source,run=run,scope="same-run-build-custody",expected_root=root_rows)
    runtime=dict(source=source,run=run,layers=claims)
    lock["ktc_production_layout"]=dict(source=source,run=run,layers=production_layers)
    out.mkdir()
    write(out/"custody.json",custody);write(out/"runtime.json",runtime);write(out/"npm-lock.json",lock)
    write(out/"independent-discovery.json",actual)
    report=dict(source=source,run=run,packages=[dict(name=p,size=root_rows[p][0],sha256=root_rows[p][1]) for p in sorted(expected_names|{"KTC-Task18-Acceptance.exe"})],embedded_zip_sha256=resources[gui_layer]["embedded_sha256"],layers=len(actual),physical_entries=sum(map(len,actual.values())),physical_bytes=sum(row[0] for rows in actual.values() for row in rows.values()),runtime_claims=sum(map(len,claims.values())),native_unique_digest_count=len(cache),electron_versions=versions,standalone_versions={k:claims[gui_layer]["runtime/"+k+".exe"]["versions"] for k in ("node","python")},expected_sha256=s.pe.sha(out/"independent-discovery.json"),runtime_sha256=s.pe.sha(out/"runtime.json"),npm_lock_sha256=s.pe.sha(out/"npm-lock.json"),original_npm_lock_sha256=s.pe.sha(desktop/"package-lock.json"))
    write(out/"capture-summary.json",report)
    print("D6_CAPTURE "+json.dumps(report,sort_keys=True))
if __name__=="__main__":
    p=argparse.ArgumentParser()
    for n in ("root","desktop","gui","tool","out","source","run","node","python"):p.add_argument(n)
    a=p.parse_args();capture(**vars(a))
