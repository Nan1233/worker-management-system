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
def discover(root,tool,work):
    actual={};refs={};resources={};counter=0
    def folder():
        nonlocal counter
        counter+=1;return work/str(counter)
    def visit(base,layer,kind):
        rows=enumerate_tree(base)
        require(layer not in actual,"duplicate archive layer")
        actual[layer]=rows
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
    return actual,refs,resources
def verify(root,inventory_bytes,sbom_bytes,trust,schema_dir,tool=None,runtime_evidence=None):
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
    with tempfile.TemporaryDirectory() as tmp:actual,refs,resources=discover(pathlib.Path(root),tool,pathlib.Path(tmp))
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
    p.add_argument("--tool");p.add_argument("--runtime-evidence")
    a=p.parse_args()
    result=verify(a.root,pathlib.Path(a.inventory).read_bytes(),pathlib.Path(a.bom).read_bytes(),parse(pathlib.Path(a.trust).read_bytes()),a.schemas,a.tool,parse(pathlib.Path(a.runtime_evidence).read_bytes()) if a.runtime_evidence else None)
    print(json.dumps(result))
