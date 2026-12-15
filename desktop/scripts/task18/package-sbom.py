"""Exact byte inventory and conservative component mapping for dedicated bundles."""
import hashlib
import importlib.util
import json
import pathlib
import re
import stat
import sys
import tempfile
import subprocess
import zipfile

def load(name):
    spec=importlib.util.spec_from_file_location(name,pathlib.Path(__file__).with_name(name+".py"))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

safe=load("verify-license-inventory")
pe=load("verify-pe-layers")
asar=load("sbom-asar")
MAX_FILES=100000
MAX_BYTES=8*1024**3

def require(ok,msg):
    if not ok: raise ValueError(msg)

def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode()

def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()

def scan(root):
    root=pathlib.Path(root).absolute()
    require(root.is_dir() and not any(safe.linked(p) for p in (root,*root.parents)),"unsafe root")
    files=[];seen=set();total=0
    for p in sorted(root.rglob("*")):
        name=p.relative_to(root).as_posix()
        require(safe.safe_name(name) and name.casefold() not in seen,"unsafe or duplicate path")
        seen.add(name.casefold())
        require(not safe.linked(p),"linked path")
        info=p.stat()
        if stat.S_ISDIR(info.st_mode):continue
        require(stat.S_ISREG(info.st_mode) and info.st_nlink==1,"nonregular or hardlinked file")
        total+=info.st_size
        require(len(files)<MAX_FILES and total<=MAX_BYTES,"inventory limit")
        files.append(dict(path=name,size=info.st_size,sha256=pe.sha(p)))
    return files

def unzip(archive,dest):
    with zipfile.ZipFile(archive) as z:
        rows=z.infolist();seen=set()
        require(len(rows)<=MAX_FILES and sum(x.file_size for x in rows)<=MAX_BYTES,"ZIP limits")
        for x in rows:
            name=x.filename.rstrip("/")
            require(safe.safe_name(name) and name.casefold() not in seen,"unsafe ZIP path")
            seen.add(name.casefold())
            require(not stat.S_ISLNK(x.external_attr>>16),"ZIP symlink")
        dest.mkdir()
        z.extractall(dest)
    scan(dest)

def component(name,version,kind,license,location):
    return dict(id=digest([location,name,version]),name=name,version=version,kind=kind,
                license_declared=license,license_concluded="NOASSERTION",location=location)

def classify(root,files,layer):
    packages={}
    for f in files:
        name=f["path"]
        if name.endswith("/package.json") and "/node_modules/" in "/"+name:
            folder=name.rsplit("/",1)[0]
            # Only package roots, not arbitrary nested package metadata.
            tail=folder.rsplit("node_modules/",1)[-1].split("/")
            if len(tail)!=(2 if tail[0].startswith("@") else 1):continue
            meta=json.loads((root/name).read_text(encoding="utf-8-sig"))
            if not isinstance(meta.get("name"),str):continue
            license=meta.get("license")
            if not isinstance(license,str):license="NOASSERTION"
            packages[folder]=component(meta["name"],meta.get("version"),"npm-runtime",license,layer+"!/"+folder)
    components={};mapping=[]
    for f in files:
        name=f["path"];low=name.lower()
        owners=[k for k in packages if name.startswith(k+"/")]
        if owners:
            c=packages[max(owners,key=len)]
        elif low.startswith("licenses/") or "license" in pathlib.PurePosixPath(low).name:
            c=component("license/source material",None,"distribution-material","NOASSERTION",layer)
        elif low.startswith("fixtures/") or low.endswith((".sqlite",".xlsx")):
            c=component("KTC acceptance data/resource",None,"resource-review","NOASSERTION",layer)
        elif low.startswith(("runtime/lib/","runtime/dlls/")) or low.startswith("runtime/python"):
            c=component("Python runtime files",None,"runtime","NOASSERTION",layer)
        elif low=="runtime/node.exe":
            c=component("Node.js",None,"runtime","NOASSERTION",layer)
        elif low in ("runtime/7z.exe","runtime/7z.dll"):
            c=component("7-Zip","26.06","runtime","NOASSERTION",layer)
        elif low.startswith(("resources/app/electron/","resources/shared/","resources/app/scripts/task18/")) and not low.endswith((".exe",".dll",".node",".pyd")):
            c=component("KTC application code",None,"first-party","UNLICENSED",layer)
        elif low.endswith((".exe",".dll",".node",".pyd",".pak",".asar",".7z")):
            c=component(pathlib.PurePosixPath(name).name,None,"unresolved-binary","NOASSERTION",layer+"!/"+name)
        else:
            c=component("unresolved resource or code",None,"unresolved","NOASSERTION",layer+"!/"+name)
        components[c["id"]]=c
        mapping.append(dict(**f,component=c["id"]))
    return dict(layer=layer,files=mapping,components=sorted(components.values(),key=lambda c:c["id"]))

def build(root,source,run,tool,gui_zip=None):
    require(re.fullmatch("[a-f0-9]{40}",source) and str(run).isdigit(),"invalid provenance")
    root=pathlib.Path(root)
    top=scan(root)
    layers=[classify(root,top,"bundle")]
    def add_asar(base,rows,layer,work):
        for i,row in enumerate(rows):
            if row["path"].lower().endswith(".asar"):
                dest=work/("asar-"+str(len(layers))+"-"+str(i))
                refs=asar.inspect(base/row["path"],dest,safe,MAX_FILES,MAX_BYTES)
                entry=classify(dest,scan(dest),layer+"!/"+row["path"])
                entry["unpacked_references"]=refs
                layers.append(entry)
    with tempfile.TemporaryDirectory(prefix="ktc-sbom-") as tmp:
        work=pathlib.Path(tmp)
        add_asar(root,top,"bundle",work)
        for i,f in enumerate(top):
            name=f["path"]
            if name.lower().endswith(".exe") and "/" in name:
                outer=work/("outer-"+str(i))
                pe.extract(root/name,outer,tool)
                rows=scan(outer)
                layers.append(classify(outer,rows,name))
                for j,r in enumerate(rows):
                    if pathlib.PurePosixPath(r["path"]).name.lower()=="app-64.7z":
                        inner=work/("inner-"+str(i)+"-"+str(j))
                        pe.extract(outer/r["path"],inner,tool)
                        inner_rows=scan(inner)
                        layers.append(classify(inner,inner_rows,name+"!/"+r["path"]))
                        add_asar(inner,inner_rows,name+"!/"+r["path"],work)
                add_asar(outer,rows,name,work)
            elif name.lower().endswith("7z2606-src.7z"):
                dest=work/("source-"+str(i))
                pe.extract(root/name,dest,tool)
                layers.append(classify(dest,scan(dest),name))
        if gui_zip:
            dest=work/"gui"
            unzip(pathlib.Path(gui_zip),dest)
            layers.append(classify(dest,scan(dest),"GUI build payload (pre-embed)"))
    require(sum(len(l["files"]) for l in layers)<=MAX_FILES and sum(f["size"] for l in layers for f in l["files"])<=MAX_BYTES,"aggregate inventory limit")
    return dict(schema="ktc-exact-inventory-v1",source=source,run=str(run),inventory_sha256=digest(top),layers=layers)

def verify(root,manifest,source,run,tool,gui_zip=None):
    expected=build(root,source,run,tool,gui_zip)
    require(manifest==expected,"inventory/component/provenance mismatch")
    return expected

if __name__=="__main__":
    root,out,source,run,tool,*extra=sys.argv[1:]
    result=build(root,source,run,tool,extra[0] if extra else None)
    target=pathlib.Path(out)
    require(not target.resolve().is_relative_to(pathlib.Path(root).resolve()),"output must be outside inventoried bundle")
    target.write_bytes(canonical(result))
    verify(root,json.loads(target.read_bytes()),source,run,tool,extra[0] if extra else None)
    print(json.dumps(dict(status="INVENTORY_GENERATED",source=source,run=run,inventory_sha256=result["inventory_sha256"],sbom_sha256=pe.sha(target),layers=len(result["layers"]),files=sum(len(l["files"]) for l in result["layers"]),components=sum(len(l["components"]) for l in result["layers"]))))
