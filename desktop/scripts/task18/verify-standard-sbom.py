"""Independent completeness verification; never calls generator build/classify."""
import hashlib,importlib.util,json,pathlib,tempfile,stat,zipfile,re,sys,uuid,argparse
HERE=pathlib.Path(__file__).parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
primitive=load("package-sbom")
schema=load("validate-cyclonedx")
def require(ok,msg):
    if not ok:raise ValueError(msg)
def sha(data):return hashlib.sha256(data).hexdigest()
def canonical(x):return json.dumps(x,sort_keys=True,separators=(",",":"),ensure_ascii=True).encode()
def parse(data):
    def pairs(p):
        d={}
        for k,v in p:
            require(k not in d,"duplicate JSON key");d[k]=v
        return d
    return json.loads(data,object_pairs_hook=pairs)
def enumerate_tree(root):
    root=root.absolute()
    require(root.is_dir() and not any(primitive.safe.linked(p) for p in (root,*root.parents)),"unsafe inventory root")
    rows={};seen=set();total=0
    for p in root.rglob("*"):
        name=p.relative_to(root).as_posix()
        require(primitive.safe.safe_name(name) and name.casefold() not in seen and not primitive.safe.linked(p),"unsafe duplicate path")
        seen.add(name.casefold());st=p.lstat()
        if stat.S_ISDIR(st.st_mode):continue
        require(stat.S_ISREG(st.st_mode) and st.st_nlink==1,"invalid file")
        total+=st.st_size
        require(len(rows)<100000 and total<=8*1024**3,"inventory limit")
        rows[name]=(st.st_size,primitive.pe.sha(p))
    return rows
def discover(root,tool,work,on_layer=None):
    actual={};refs={};resources={};metadata={};counter=0
    def folder():
        nonlocal counter
        counter+=1;return work/str(counter)
    def visit(base,layer,kind):
        rows=enumerate_tree(base)
        require(layer not in actual,"duplicate archive layer")
        actual[layer]=rows
        if on_layer is not None:on_layer(base,layer,rows,kind)
        metadata[layer]={}
        for name,(size,digest) in rows.items():
            if pathlib.PurePosixPath(name).name=='package.json':
                require(size<=16*1024**2,'package metadata limit')
                data=(base/name).read_bytes();require(sha(data)==digest,'metadata changed')
                metadata[layer][name]=parse(data.decode('utf-8-sig'))
        require(sum(map(len,actual.values()))<=100000 and sum(v[0] for a in actual.values() for v in a.values())<=8*1024**3,"aggregate inventory limit")
        for name,(size,digest) in rows.items():
            p=base/name;leaf=p.name.lower()
            if leaf.endswith(".asar") and kind in ("bundle","installer","application"):
                dest=folder();child=layer+"!/"+name
                refs[child]=primitive.asar.inspect(p,dest,primitive.safe,100000,8*1024**3)
                visit(dest,child,"asar")
            elif kind=="bundle" and leaf=="ktc-task18-acceptance.exe":
                dest=folder();archive=dest.with_suffix(".zip")
                child=name+"!/payload.zip"
                resources[child]=primitive.gui_resource(p,archive,work,digest)
                primitive.unzip(archive,dest);visit(dest,child,"gui")
            elif kind=="bundle" and (leaf in ("ktc-task18-setup.exe","ktc-task18-portable.exe") or leaf=="7z2606-src.7z"):
                dest=folder();primitive.pe.extract(p,dest,tool);visit(dest,name,"source" if leaf.endswith(".7z") else "installer")
            elif kind=="installer" and leaf=="app-64.7z":
                dest=folder();primitive.pe.extract(p,dest,tool);visit(dest,layer+"!/"+name,"application")
    visit(root,"bundle","bundle")
    return actual,refs,resources,metadata

def verify_ownership(layers,actual,metadata,refs,claims,npm_lock):
    """Check byte-grounded identity assertions, not regenerate classification."""
    layout=(npm_lock or {}).get("ktc_production_layout")
    bound_layers=layout["layers"] if layout is not None else {}
    require(set(bound_layers)<=set(metadata),"npm layout layer missing")
    packages={}
    for layer,docs in metadata.items():
        bound=bound_layers.get(layer)
        seen=set()
        for path,doc in docs.items():
            folder=path.rpartition("/")[0]
            if "node_modules/" not in folder:continue
            tail=folder.rsplit("node_modules/",1)[-1].split("/")
            if len(tail)!=(2 if tail[0].startswith("@") else 1):continue
            key="node_modules/"+folder.split("node_modules/",1)[1]
            binding=None
            if bound is not None:
                require(folder in bound,"actual npm destination missing")
                binding=bound[folder]
                require(set(binding)=={"origin","name","version","sha256"} and binding["name"]==doc.get("name") and binding["version"]==doc.get("version") and binding["sha256"]==actual[layer][path][1],"actual npm destination metadata mismatch")
                key=binding["origin"]
                require(key.startswith("node_modules/") and key.rsplit("node_modules/",1)[1]=="/".join(tail) and key in npm_lock["packages"],"actual npm origin identity mismatch")
                seen.add(folder)
            locked=(npm_lock or {}).get("packages",{}).get(key)
            require(doc.get("name")== (locked.get("name","/".join(tail)) if locked is not None else "/".join(tail)),"actual npm name mismatch")
            if locked is not None:require(doc.get("version")==locked.get("version"),"actual npm lock version mismatch")
            packages[layer,folder]=(doc,path,locked,key,binding)
        if bound is not None:require(seen==set(bound),"actual npm destination coverage mismatch")
    aliases={}
    for child,members in refs.items():
        parent,archive=child.rsplit("!/",1)
        for p in members:aliases[parent,archive+".unpacked/"+p]=(child,p)
    pin=primitive.components.read(HERE/"sevenzip-lock.json")
    def package_for(layer,path):
        parent=path.rpartition("/")[0]
        while parent:
            if (layer,parent) in packages:return parent,packages[layer,parent]
            parent=parent.rpartition("/")[0]
        return None
    for layer,l in layers.items():
        cs={c["id"]:c for c in l["components"]}
        for f in l["files"]:
            p=f["path"];low=p.lower();base=pathlib.PurePosixPath(low).name;c=cs[f["component"]];ev=c["evidence"]
            logical_layer,logical_path=aliases.get((layer,p),(layer,p))
            pkg=package_for(logical_layer,logical_path)
            if pkg:
                folder,(doc,meta,locked,key,binding)=pkg
                require(c["kind"]=="npm-runtime" and c["location"]==logical_layer+"!/"+folder and c["name"]==doc["name"] and c["version"]==doc.get("version"),"npm ownership identity mismatch")
                expected={"metadata":meta,"sha256":actual[logical_layer][meta][1],"lock_path":key if locked is not None else None,"lock_dev":locked.get("dev",False) if locked is not None else None,"lock_status":"match" if locked is not None else "unavailable","packaging_anomaly":bool(locked and locked.get("dev"))}
                if binding is not None:expected["production_destination"]=folder
                require(ev==expected and c["version_status"]==("verified" if locked is not None and doc.get("version") else "metadata-only" if doc.get("version") else "unresolved"),"npm evidence mismatch")
                require(c["license_declared"]==(doc.get("license") if isinstance(doc.get("license"),str) else "NOASSERTION") and c["upstream"]==(locked.get("resolved") if locked is not None else None),"npm metadata mismatch")
                continue
            require(c["kind"]!="npm-runtime","npm owner without actual package root")
            gui="!/payload.zip" in layer
            pinned=(gui and low in ("runtime/7z.exe","runtime/7z.dll","runtime/license.txt")) or low.startswith("licenses/7-zip/") or low=="licenses/license.txt"
            if pinned:
                expected={"7z.exe":pin["files"]["7z.exe"],"7z.dll":pin["files"]["7z.dll"],"license.txt":pin["files"]["License.txt"],"binary-license.txt":pin["files"]["License.txt"],"source-license.txt":pin["source_license_sha256"],pin["source"]["name"]:pin["source"]["sha256"]}.get(base)
                if expected:
                    kind="runtime" if base in ("7z.exe","7z.dll") else "distribution-material"
                    require(f["sha256"]==expected and c["name"]=="7-Zip" and c["version"]==pin["version"] and c["kind"]==kind and c["location"]==layer+"!/"+kind,"pinned identity mismatch")
                    continue
            claim=claims.get(layer,{}).get(p)
            if claim and claim["method"]=="packaged-main-process.versions":
                require(c["name"]=="Electron" and c["kind"]=="runtime" and c["version"]==claim["versions"]["electron"] and ev==claim,"Electron runtime identity mismatch")
            if gui and low=="runtime/node.exe":
                require(c["name"]=="Node.js" and c["kind"]=="runtime" and c["version"]==(claim or {}).get("versions",{}).get("node"),"Node runtime identity mismatch")
            if gui and (low.startswith(("runtime/lib/","runtime/dlls/")) or re.fullmatch(r"runtime/python(?:3|312)?\.(?:exe|dll)",low)):
                py=claims.get(layer,{}).get("runtime/python.exe",{})
                require(c["name"]=="Python" and c["kind"]=="runtime" and c["version"]==py.get("versions",{}).get("python"),"Python runtime identity mismatch")
            if c["kind"]=="first-party":
                source_path=low.startswith(("resources/app/electron/","resources/shared/","resources/app/scripts/task18/","electron/","scripts/task18/")) and not low.endswith((".exe",".dll",".node",".pyd"))
                app_metadata=low in ("package.json","resources/app/package.json") and metadata[layer].get(p,{}).get("name")=="ktc-production-control-desktop"
                gui_script=gui and base in ("verify-delivery.py","verify-pe-layers.py","verify-snapshot.cjs","verify-office2016.ps1","trusted-manifests.sha256")
                require(source_path or app_metadata or gui_script or base=="ktc-task18-acceptance.exe","unsupported first-party ownership")
            if c["kind"]=="unresolved-file":
                require(ev==(claim or {"file":p,"sha256":f["sha256"],"basis":"no confirmed owner; inspect file metadata and upstream at D6"}),"unresolved evidence mismatch")
                require(c["version"]==(claim or {}).get("versions",{}).get("file"),"unresolved runtime version mismatch")
        for c in cs.values():
            if c["kind"]=="embedded-runtime":
                anchor=c["evidence"]["anchor"];runtime=claims.get(layer,{}).get(anchor,{})
                key={"Chromium":"chrome","Node.js (Electron)":"node","SQLite":"sqlite"}.get(c["name"])
                require(key and c["version"]==runtime.get("versions",{}).get(key) and c["evidence"]["runtime_evidence"]==runtime,"embedded runtime version mismatch")

def verify(root,inventory_bytes,sbom_bytes,trust,schema_dir,tool=None,runtime_evidence=None,npm_lock=None):
    require(isinstance(trust,dict) and set(trust)=={"source","run","inventory_sha256","sbom_sha256","expected_files"},"invalid trust manifest")
    require(isinstance(trust["source"],str) and re.fullmatch("[a-f0-9]{40}",trust["source"]) and isinstance(trust["run"],str) and re.fullmatch("[0-9]+",trust["run"]),"invalid trust provenance")
    require(all(isinstance(trust[k],str) and re.fullmatch("[a-f0-9]{64}",trust[k]) for k in ("inventory_sha256","sbom_sha256")),"invalid trust checksum")
    require(isinstance(trust["expected_files"],dict) and "bundle" in trust["expected_files"],"external expected inventory required")
    for layer,rows in trust["expected_files"].items():
        require(isinstance(layer,str) and isinstance(rows,dict),"invalid expected layer")
        for p,value in rows.items():
            require(primitive.safe.safe_name(p) and isinstance(value,(list,tuple)) and len(value)==2 and type(value[0]) is int and value[0]>=0 and isinstance(value[1],str) and re.fullmatch("[a-f0-9]{64}",value[1]),"invalid expected file")
    require(sha(inventory_bytes)==trust["inventory_sha256"] and sha(sbom_bytes)==trust["sbom_sha256"],"trusted document checksum mismatch")
    inv=parse(inventory_bytes);bom=parse(sbom_bytes)
    require(inv["schema"]=="ktc-exact-inventory-v1" and inv["source"]==trust["source"] and inv["run"]==str(trust["run"]),"inventory provenance mismatch")
    schema.validate(bom,schema_dir)
    with tempfile.TemporaryDirectory() as tmp:actual,refs,resources,metadata=discover(pathlib.Path(root),tool,pathlib.Path(tmp))
    require(actual=={k:{p:tuple(v) for p,v in rows.items()} for k,rows in trust["expected_files"].items()},"trusted expected inventory mismatch")
    layers={l["layer"]:l for l in inv["layers"]}
    require(len(layers)==len(inv["layers"]) and set(layers)==set(actual),"missing/extra archive layer")
    require(inv["inventory_sha256"]==sha(canonical([dict(path=p,size=v[0],sha256=v[1]) for p,v in sorted(actual["bundle"].items())])),"root inventory checksum mismatch")
    global_components={};global_evidence={};owners={}
    claims=(runtime_evidence or {}).get("layers",{})
    if runtime_evidence:require(runtime_evidence["source"]==inv["source"] and runtime_evidence["run"]==inv["run"],"runtime provenance mismatch")
    require(set(claims)<=set(layers),"unused runtime evidence layer")
    for name,l in layers.items():
        rows={f["path"]:f for f in l["files"]}
        require(len(rows)==len(l["files"]) and {p:(f["size"],f["sha256"]) for p,f in rows.items()}==actual[name],"actual file inventory mismatch")
        require(l.get("unpacked_references")==refs.get(name),"ASAR references mismatch")
        require(l.get("resource")==resources.get(name),"embedded ZIP checksum mismatch")
        cs={c["id"]:c for c in l["components"]}
        require(len(cs)==len(l["components"]),"duplicate component ID")
        grouped={}
        for p,f in rows.items():
            require(f["component"] in cs,"missing component owner");grouped.setdefault(f["component"],set()).add(p);owners[name,p]=f["component"]
        observed={}
        for cid,c in cs.items():
            require(cid==sha(canonical([c["location"],c["name"],c["version"]])) and c.get("evidence"),"invalid component identity/evidence")
            core={k:v for k,v in c.items() if k!="file_evidence"}
            require(cid not in global_components or global_components[cid]==core,"consolidated metadata conflict")
            global_components[cid]=core
            ev=c.get("file_evidence",[]);paths={e["path"] for e in ev}
            require(len(paths)==len(ev) and paths==grouped.get(cid,set()),"missing file evidence")
            if not paths:
                anchor=c["evidence"].get("anchor")
                require(c["kind"]=="embedded-runtime" and anchor in rows and rows[anchor]["sha256"]==c["evidence"].get("sha256") and cs[rows[anchor]["component"]]["name"]=="Electron","orphan component")
            for e in ev:
                require(e["sha256"]==rows[e["path"]]["sha256"],"file evidence hash mismatch")
                if "runtime_claim" in e:observed[e["path"]]=e["runtime_claim"]
                if c["kind"]=="unresolved-file":
                    require(c["name"]==pathlib.PurePosixPath(e["path"]).name.lower() and c["location"]==name+"!/"+e["path"],"unresolved owner identity mismatch")
                global_evidence.setdefault(cid,[]).append(dict(e,layer=name))
        require(observed==claims.get(name,{}),"runtime evidence mismatch")
        primitive.components.runtime_versions(None,l["files"],observed,inv["source"],inv["run"],name)
    for child,members in refs.items():
        parent,archive=child.rsplit("!/",1)
        for p in members:
            require((parent,archive+".unpacked/"+p) in owners and (child,p) not in owners,"packed/unpacked duplicate or missing file")
            candidates=[c for c in layers[child]["components"] if c["kind"]=="npm-runtime" and (child+"!/"+p).startswith(c["location"]+"/")]
            if candidates:require(owners[parent,archive+".unpacked/"+p]==max(candidates,key=lambda c:len(c["location"]))["id"],"packed/unpacked ownership mismatch")
    layout=(npm_lock or {}).get("ktc_production_layout")
    if layout is not None:
        require(set(layout)=={"source","run","layers"} and layout["source"]==trust["source"] and layout["run"]==trust["run"],"actual npm layout provenance mismatch")
    verify_ownership(layers,actual,metadata,refs,claims,npm_lock)
    consolidated={c["id"]:c for c in inv["components"]}
    require(len(consolidated)==len(inv["components"]) and set(consolidated)==set(global_components),"duplicate/missing logical component")
    for cid,c in consolidated.items():
        require({k:v for k,v in c.items() if k!="file_evidence"}==global_components[cid],"consolidated metadata conflict")
        require(sorted(map(canonical,c.get("file_evidence",[])))==sorted(map(canonical,global_evidence.get(cid,[]))),"consolidated evidence mismatch")
    bc={c["bom-ref"]:c for c in bom["components"]}
    require(len(bc)==len(bom["components"]) and set(bc)==set(consolidated),"duplicate/missing bom-ref")
    require(set(bom)=={"bomFormat","specVersion","version","serialNumber","metadata","components"} and bom["version"]==1,"unsupported SBOM claims")
    metadata=bom["metadata"];rootref=metadata["component"]["bom-ref"]
    require(set(metadata)=={"component","properties"} and metadata["component"]=={"type":"application","name":"KTC Task18 acceptance bundle","bom-ref":"ktc-bundle:"+sha(inventory_bytes)},"root component identity mismatch")
    require(bom["serialNumber"]=="urn:uuid:"+str(uuid.uuid5(uuid.NAMESPACE_URL,rootref)),"document identity mismatch")
    def properties(rows):
        result={p["name"]:p["value"] for p in rows}
        require(len(result)==len(rows),"duplicate property")
        return result
    require(rootref not in bc,"duplicate root bom-ref")
    props=properties(metadata["properties"])
    require(set(props)=={"ktc:source","ktc:run","ktc:exact_inventory_sha256","ktc:dependency_graph"} and props["ktc:dependency_graph"]=="unknown","unsupported metadata properties")
    require(props["ktc:source"]==inv["source"] and props["ktc:run"]==inv["run"] and props["ktc:exact_inventory_sha256"]==sha(inventory_bytes),"SBOM provenance mismatch")
    for cid,c in bc.items():
        expected=consolidated[cid]
        require(c["name"]==expected["name"] and c.get("version")== (expected["version"] if expected["version_status"]=="verified" else None),"SBOM component mismatch")
        kinds={"npm-runtime":"library","embedded-runtime":"library","third-party-native":"library","runtime":"application","first-party":"application","installer-component":"application","distribution-material":"data","first-party-fixture":"data","first-party-resource-review":"data"}
        require(c["type"]==kinds.get(expected["kind"],"file"),"component type mismatch")
        values={k:expected.get(k) for k in ("kind","location","version_status","version_reason","license_declared","license_concluded")}
        if expected.get("version") and expected["version_status"]!="verified":values["reported_version"]=expected["version"]
        require(properties(c["properties"])=={"ktc:"+k:str(val) for k,val in values.items() if val is not None},"component property mismatch")
        external=[{"type":"other","url":expected["upstream"]}] if expected.get("upstream") and expected["upstream"].startswith(("http://","https://")) else None
        require(c.get("externalReferences")==external,"component reference mismatch")
        allowed={"type","name","bom-ref","properties"}
        if expected.get("version") and expected["version_status"]=="verified":allowed.add("version")
        if external:allowed.add("externalReferences")
        require(set(c)==allowed,"unsupported component claims")
    require(not bom.get("dependencies"),"unsupported dependency relationships")
    return dict(status="VERIFIED",source=inv["source"],run=inv["run"],inventory_sha256=sha(inventory_bytes),sbom_sha256=sha(sbom_bytes),files=len(owners),components=len(bc),license_compliance="NOT_ASSESSED",distribution_approval=False)
if __name__=="__main__":
    p=argparse.ArgumentParser()
    for name in ("root","inventory","bom","trust","schemas"):p.add_argument(name)
    p.add_argument("--tool");p.add_argument("--runtime-evidence");p.add_argument("--npm-lock")
    a=p.parse_args()
    result=verify(a.root,pathlib.Path(a.inventory).read_bytes(),pathlib.Path(a.bom).read_bytes(),parse(pathlib.Path(a.trust).read_bytes()),a.schemas,a.tool,parse(pathlib.Path(a.runtime_evidence).read_bytes()) if a.runtime_evidence else None,parse(pathlib.Path(a.npm_lock).read_bytes()) if a.npm_lock else None)
    print(json.dumps(result))
