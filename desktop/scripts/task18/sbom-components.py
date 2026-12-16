"""Component ownership from shipped files; version claims require byte-bound evidence."""
import json
import pathlib
import re
import hashlib

HERE=pathlib.Path(__file__).parent
def require(ok,msg):
    if not ok:raise ValueError(msg)
def read(p):
    require(p.stat().st_size<=16*1024**2,"metadata size limit")
    return json.loads(p.read_text(encoding="utf-8-sig"))
def sha(p):
    with p.open("rb") as f:return hashlib.file_digest(f,"sha256").hexdigest()
def owner_id(location,name,version):
    return hashlib.sha256(json.dumps([location,name,version],ensure_ascii=True,separators=(",",":")).encode()).hexdigest()

def make(name,version,kind,location,evidence,license="NOASSERTION",upstream=None):
    return dict(id=owner_id(location,name,version),name=name,version=version,kind=kind,location=location,
                evidence=evidence,license_declared=license,license_concluded="NOASSERTION",upstream=upstream,
                version_status="verified" if version else "unresolved",
                version_reason=None if version else "No byte-bound version evidence; inspect upstream binary metadata at D6")

def runtime_versions(root,files,evidence,source,run,layer):
    by_path={f["path"]:f for f in files}
    found={}
    require(evidence is None or isinstance(evidence,dict),"invalid runtime claims")
    for path,claim in (evidence or {}).items():
        require(isinstance(source,str) and re.fullmatch("[a-f0-9]{40}",source) and str(run).isdigit(),"expected runtime provenance required")
        require(isinstance(claim,dict) and claim.get("source")==source and claim.get("run")==str(run),"runtime claim provenance mismatch")
        require(claim.get("layer")==layer and claim.get("path")==path,"runtime claim location mismatch")
        require(path in by_path and claim.get("sha256")==by_path[path]["sha256"] and re.fullmatch("[a-f0-9]{64}",claim["sha256"]),"runtime evidence hash mismatch")
        method=claim.get("method");status=claim.get("status");versions=claim.get("versions")
        require(isinstance(versions,dict),"invalid version schema")
        base=pathlib.PurePosixPath(path).name.casefold()
        def numeric(v,pattern=r"\d+(?:\.\d+){1,3}(?:[-+][\w.-]+)?"):
            return isinstance(v,str) and re.fullmatch(pattern,v)
        if method=="trusted-build-runtime-probe":
            require(status=="verified" and ((set(versions)=={"node"} and base in ("node","node.exe")) or (set(versions)=={"python"} and re.fullmatch(r"python(?:\d+(?:\.\d+)?)?(?:\.exe)?",base))),"runtime method/status/schema mismatch")
            require(all(numeric(v,r"\d+\.\d+\.\d+(?:[-+][\w.-]+)?") for v in versions.values()),"invalid runtime version")
        elif method=="packaged-main-process.versions":
            require(status=="verified" and base.endswith(".exe") and set(versions)=={"electron","chrome","node","sqlite"} and all(numeric(v) for v in versions.values()),"Electron method/status/schema mismatch")
        elif method=="windows-pe-file-version":
            require(base.endswith((".dll",".exe",".node",".pyd")) and claim.get("upstream_verified") is False,"native evidence scope mismatch")
            if status=="metadata-only":
                require("file" in versions and set(versions)<= {"file","product"} and numeric(versions["file"],r"\d+(?:\.\d+){3}") and ("product" not in versions or numeric(versions["product"])),"invalid native version metadata")
            else:
                require(status=="unresolved" and not versions and isinstance(claim.get("reason"),str) and bool(claim["reason"].strip()),"invalid unresolved native evidence")
        else:raise ValueError("unsupported runtime evidence method")
        found[path]=claim
    return found

def classify(root,files,layer,lock=None,evidence=None,seven=None,metadata_root=None,source=None,run=None):
    root=pathlib.Path(root)
    metadata_root=pathlib.Path(metadata_root) if metadata_root else root
    seven=seven or read(HERE/"sevenzip-lock.json")
    require(seven["version"]=="26.06" and seven["architecture"]=="x64" and all(re.fullmatch("[a-f0-9]{64}",h) for h in [*seven["files"].values(),seven["source"]["sha256"],seven["source_license_sha256"]]),"invalid 7-Zip lock")
    records={f["path"]:f for f in files}
    require(len(records)==len(files),"duplicate file mapping")
    claims=runtime_versions(root,files,evidence,source,run,layer)
    layout=(lock or {}).get("ktc_production_layout")
    bound=None
    if layout is not None:
        require(set(layout)=={"source","run","layers"} and layout["source"]==source and layout["run"]==str(run),"npm layout provenance mismatch")
        bound=layout["layers"].get(layer)
    seen_bound=set()
    packages={}
    metadata={}
    # Metadata may be in packed ASAR while native files are in the physical sidecar.
    for p in metadata_root.rglob("package.json"):
        rel=p.relative_to(metadata_root).as_posix()
        folder=rel.rsplit("/",1)[0] if "/" in rel else ""
        if "node_modules/" not in folder:continue
        tail=folder.rsplit("node_modules/",1)[-1].split("/")
        if len(tail)!=(2 if tail[0].startswith("@") else 1):continue
        m=read(p)
        require(isinstance(m.get("name"),str),"missing package name")
        installed="/".join(tail)
        version=m.get("version")
        require(version is None or (isinstance(version,str) and version.strip()),"invalid npm version")
        key="node_modules/"+folder.split("node_modules/",1)[1]
        matches=(lock or {}).get("packages",{})
        binding=None
        if bound is not None:
            require(folder in bound,"npm destination absent from trusted collector layout")
            binding=bound[folder]
            require(set(binding)=={"origin","name","version","sha256"} and binding["name"]==m["name"] and binding["version"]==version and binding["sha256"]==sha(p),"npm destination metadata mismatch")
            key=binding["origin"]
            require(key.startswith("node_modules/") and key.rsplit("node_modules/",1)[1]==installed and key in matches,"npm origin identity mismatch")
            seen_bound.add(folder)
        locked=matches.get(key)
        if locked is not None:
            require(version==locked.get("version") and m["name"]==locked.get("name",installed),"npm lock version/name mismatch: "+key)
        else:
            require(m["name"]==installed,"unverified npm alias: "+key)
        license=m.get("license") if isinstance(m.get("license"),str) else "NOASSERTION"
        metadata[folder]=m
        packages[folder]=make(m["name"],version,"npm-runtime",layer+"!/"+folder,
            {"metadata":rel,"sha256":sha(p),"lock_path":key if locked else None,"lock_dev":locked.get("dev",False) if locked else None,"lock_status":"match" if locked else "unavailable","packaging_anomaly":bool(locked and locked.get("dev"))},
            license,locked.get("resolved") if locked else None)
        if binding is not None:
            packages[folder]["evidence"]["production_destination"]=folder
        if version and not locked:packages[folder]["version_status"]="metadata-only"
    if bound is not None:require(seen_bound==set(bound),"npm destination coverage mismatch")
    appmeta=None
    for p in [metadata_root/"package.json",metadata_root/"resources/app/package.json"]:
        if p.is_file():
            m=read(p)
            if m.get("name")=="ktc-production-control-desktop":appmeta=(m,p.relative_to(metadata_root).as_posix(),sha(p))
    components={};mapping=[];assigned=set()
    def assign(f,c):
        require(f["path"] not in assigned,"duplicate ownership")
        assigned.add(f["path"])
        if c["id"] not in components:
            components[c["id"]]=dict(c,file_evidence=[])
        components[c["id"]]["file_evidence"].append({"path":f["path"],"sha256":f["sha256"],"detail":c["evidence"]})
        mapping.append(dict(**f,component=c["id"]))
        if f["path"] in claims:
            components[c["id"]]["file_evidence"][-1]["runtime_claim"]=claims[f["path"]]
    def simple(name,kind,version=None,location=None,ev=None,license="NOASSERTION",upstream=None):
        return make(name,version,kind,location or layer,ev or {"scope":layer,"basis":"packaging layout"},license,upstream)
    electron_paths=[p for p in records if "electron" in claims.get(p,{}).get("versions",{}) or (pathlib.PurePosixPath(p).name.casefold()=="ktc task18 acceptance.exe" and "!/payload.zip" not in layer)]
    require(len(electron_paths)<=1,"ambiguous Electron anchor")
    electron_anchor=electron_paths[0] if len(electron_paths)==1 else None
    electron_base=electron_anchor.rsplit("/",1)[0]+"/" if electron_anchor and "/" in electron_anchor else ""
    electron_claim=claims.get(electron_anchor,{})
    electron_versions=electron_claim.get("versions",{})
    gui="!/payload.zip" in layer
    python_claim=claims.get("runtime/python.exe",{})
    python_version=python_claim.get("versions",{}).get("python")
    for f in files:
        path=f["path"];low=path.lower();base=pathlib.PurePosixPath(low).name
        parent=path.rpartition("/")[0]
        while parent and parent not in packages:parent=parent.rpartition("/")[0]
        if parent:
            c=packages[parent]
        elif (gui and low in ("runtime/7z.exe","runtime/7z.dll","runtime/license.txt")) or low.startswith("licenses/7-zip/") or low=="licenses/license.txt":
            expected={"7z.exe":seven["files"]["7z.exe"],"7z.dll":seven["files"]["7z.dll"],"license.txt":seven["files"]["License.txt"],"binary-license.txt":seven["files"]["License.txt"],"source-license.txt":seven["source_license_sha256"],seven["source"]["name"]:seven["source"]["sha256"]}.get(base)
            if expected:
                require(f["sha256"]==expected,"7-Zip digest mismatch: "+path)
                kind="runtime" if base in ("7z.exe","7z.dll") else "distribution-material"
                c=simple("7-Zip",kind,seven["version"],layer+"!/"+kind,{"pins":{**seven["files"],seven["source"]["name"]:seven["source"]["sha256"],"source-License.txt":seven["source_license_sha256"]},"source":seven["upstream"]+seven["source"]["name"]},"NOASSERTION",seven["upstream"])
            else:c=simple("7-Zip distribution metadata","distribution-material",location=layer+"!/"+path,ev={"file":path,"sha256":f["sha256"]})
        elif gui and low=="runtime/node.exe":
            c=simple("Node.js","runtime",claims.get(path,{}).get("versions",{}).get("node"),ev=claims.get(path,{"file":path,"sha256":f["sha256"]}),upstream="https://nodejs.org/")
        elif gui and (low.startswith(("runtime/lib/","runtime/dlls/")) or re.fullmatch(r"runtime/python(?:3|312)?\.(?:exe|dll)",low)):
            c=simple("Python","runtime",python_version,ev=python_claim or {"anchor":"runtime/python.exe","basis":"runtime copy layout"},upstream="https://www.python.org/")
        elif electron_anchor and (path==electron_anchor or low.startswith(electron_base.lower()+"locales/") or (path.startswith(electron_base) and "/" not in path[len(electron_base):] and (base in ("icudtl.dat","resources.pak","snapshot_blob.bin","v8_context_snapshot.bin","license.electron.txt","licenses.chromium.html") or base.endswith((".pak",".dll",".bin"))))):
            if base.startswith(("vcruntime","msvcp","ucrtbase")):
                c=simple(base,"third-party-native",claims.get(path,{}).get("versions",{}).get("file"),layer+"!/"+path,claims.get(path,{"file":path,"sha256":f["sha256"]}))
            else:
                c=simple("Electron","runtime",electron_versions.get("electron"),layer+"!/"+electron_anchor,electron_claim or {"anchor":electron_anchor,"sha256":records[electron_anchor]["sha256"]},upstream="https://github.com/electron/electron")
        elif base in ("ktc-task18-setup.exe","ktc-task18-portable.exe") or "$pluginsdir" in low or base in ("app-64.7z","app-32.7z"):
            c=simple(base,"installer-component",claims.get(path,{}).get("versions",{}).get("file"),layer+"!/"+path,claims.get(path,{"file":path,"sha256":f["sha256"],"basis":"installer layout; NSIS version not inferred"}))
        elif low.startswith("licenses/") or (gui and "license" in base):
            c=simple(base,"distribution-material",location=layer+"!/"+path,ev={"file":path,"sha256":f["sha256"]})
        elif low.startswith("fixtures/") or low.endswith((".sqlite",".xlsx")):
            kind="first-party-fixture" if low.startswith("fixtures/") or re.match(r"(setup|portable)-",low) else "first-party-resource-review"
            c=simple("KTC synthetic fixture" if kind.endswith("fixture") else "KTC template/resource",kind,location=layer+"!/"+kind)
        elif (low.startswith(("resources/app/electron/","resources/shared/","resources/app/scripts/task18/","electron/","scripts/task18/")) and not low.endswith((".exe",".dll",".node",".pyd"))) or (appmeta and low in ("package.json","resources/app/package.json")) or (gui and base in ("verify-delivery.py","verify-pe-layers.py","verify-snapshot.cjs","verify-office2016.ps1","trusted-manifests.sha256")) or base=="ktc-task18-acceptance.exe":
            c=simple("KTC shared modules" if "/shared/" in low else "KTC verifier" if gui else "KTC application/GUI","first-party",appmeta[0].get("version") if appmeta else None,ev={"metadata":appmeta[1],"sha256":appmeta[2]} if appmeta else {"file":path,"sha256":f["sha256"]},license="UNLICENSED")
        else:
            c=simple(base,"unresolved-file",claims.get(path,{}).get("versions",{}).get("file"),location=layer+"!/"+path,ev=claims.get(path,{"file":path,"sha256":f["sha256"],"basis":"no confirmed owner; inspect file metadata and upstream at D6"}))
        if c["evidence"].get("method")=="windows-pe-file-version":
            c["version_status"]=c["evidence"]["status"]
            c["version_reason"]="PE resource only; upstream not verified" if c["version"] else c["evidence"]["reason"]
        assign(f,c)
    # Embedded runtime components share the exact Electron executable anchor; no duplicate file ownership.
    if electron_anchor:
        for name,key in [("Chromium","chrome"),("Node.js (Electron)","node"),("SQLite","sqlite")]:
            c=simple(name,"embedded-runtime",electron_versions.get(key),layer+"!/"+electron_anchor+"#"+key,
                {"anchor":electron_anchor,"sha256":records[electron_anchor]["sha256"],"runtime_evidence":electron_claim,"contained_in":"Electron"})
            components[c["id"]]=c
    result=dict(layer=layer,files=mapping,components=sorted(components.values(),key=lambda c:c["id"]))
    validate(result)
    return result

def bind_unpacked(physical,packed,archive_path,refs):
    """Share logical npm identity without copying physical files into the ASAR layer."""
    prefix=archive_path+".unpacked/"
    owners={c["location"][len(packed["layer"]+"!/"):]:c for c in packed["components"] if c["kind"]=="npm-runtime"}
    rows={f["path"]:f for f in physical["files"]}
    comps={c["id"]:c for c in physical["components"]}
    for rel in refs:
        require(prefix+rel in rows,"missing physical unpacked inventory")
        f=rows[prefix+rel]
        parent=rel.rpartition("/")[0]
        while parent and parent not in owners:parent=parent.rpartition("/")[0]
        if not parent:continue
        c=owners[parent]
        if f["component"]==c["id"]:continue
        old=comps[f["component"]]
        old_evidence=next(e for e in old["file_evidence"] if e["path"]==f["path"])
        old["file_evidence"]=[e for e in old.get("file_evidence",[]) if e["path"]!=f["path"]]
        f["component"]=c["id"]
        if c["id"] not in comps:comps[c["id"]]=dict(c,file_evidence=[])
        new_evidence={"path":f["path"],"sha256":f["sha256"],"detail":c["evidence"]}
        if "runtime_claim" in old_evidence:new_evidence["runtime_claim"]=old_evidence["runtime_claim"]
        comps[c["id"]]["file_evidence"].append(new_evidence)
    used={f["component"] for f in physical["files"]}
    physical["components"]=sorted((c for c in comps.values() if c["id"] in used or c["kind"]=="embedded-runtime"),key=lambda c:c["id"])
    validate(physical)

def validate(layer):
    files=layer["files"];comps=layer["components"];ids={c["id"]:c for c in comps}
    require(len(ids)==len(comps),"duplicate component instance")
    require(len({f["path"] for f in files})==len(files),"duplicate mapping")
    used=set()
    for f in files:
        require(f.get("component") in ids,"file without component")
        used.add(f["component"])
    for c in comps:
        require(c.get("evidence"),"component without evidence")
        require(c["id"] in used or (c["kind"]=="embedded-runtime" and any(f["path"]==c["evidence"].get("anchor") and f["sha256"]==c["evidence"].get("sha256") for f in files)),"component without corresponding file")
    return True


def consolidate(layers):
    """One logical component per ID, preserving physical layer-qualified evidence."""
    combined={}; seen=set(); used=set()
    for layer in layers:
        validate(layer)
        name=layer["layer"]
        rows={f["path"]:f for f in layer["files"]}
        for f in rows.values():
            key=(name,f["path"])
            require(key not in seen,"duplicate physical file")
            seen.add(key);used.add(f["component"])
        ownership={}
        for f in rows.values():ownership.setdefault(f["component"],{})[f["path"]]=f
        for c in layer["components"]:
            cid=c["id"]
            core={k:v for k,v in c.items() if k not in ("file_evidence",)}
            if cid not in combined:combined[cid]=dict(core,file_evidence=[])
            target=combined[cid]
            require({k:v for k,v in target.items() if k!="file_evidence"}==core,"logical component metadata conflict")
            evidence={e["path"]:e for e in c.get("file_evidence",[])}
            owned=ownership.get(cid,{})
            require(len(evidence)==len(c.get("file_evidence",[])) and set(evidence)==set(owned),"component file evidence mismatch")
            for path,e in evidence.items():
                require(e["sha256"]==owned[path]["sha256"],"component evidence checksum mismatch")
                target["file_evidence"].append(dict(e,layer=name))
    require(all(cid in used or c["kind"]=="embedded-runtime" for cid,c in combined.items()),"orphan component")
    return sorted(combined.values(),key=lambda c:c["id"])
