"""Byte-bound notice candidates from verified physical inventory.
Not a legal conclusion: missing or unknown evidence stays OPEN.
"""
import argparse,hashlib,json,pathlib,re,importlib.util
HERE=pathlib.Path(__file__).resolve().parent
def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
v=load("verify-standard-sbom")
def require(ok,msg):
    if not ok:raise ValueError(msg)
def normalize(value):
    # Only unambiguous aliases; never guess a license from text or package name.
    aliases={"Apache 2.0":"Apache-2.0","Apache License 2.0":"Apache-2.0","BSD 2-Clause":"BSD-2-Clause","BSD 3-Clause":"BSD-3-Clause"}
    value=aliases.get(value,value)
    known={"MIT","ISC","Apache-2.0","BSD-2-Clause","BSD-3-Clause","0BSD","MPL-2.0","LGPL-2.1-only","LGPL-2.1-or-later","GPL-2.0-only","GPL-3.0-only","Unlicense","Python-2.0","PSF-2.0","CC0-1.0"}
    return value if value in known else "NOASSERTION"
def collect(root,inventory_bytes,bom_bytes,trust,schemas,tool=None,runtime=None,lock=None):
    verified=v.verify(root,inventory_bytes,bom_bytes,trust,schemas,tool,runtime,lock)
    inv=v.parse(inventory_bytes)
    by_id={c["id"]:c for c in inv["components"]}
    texts={}
    import tempfile
    def observe(base,layer,rows,kind):
        for p,(size,digest) in rows.items():
            leaf=pathlib.PurePosixPath(p).name.lower()
            if not re.fullmatch(r"(?:[a-z0-9_.-]+-)?(?:licen[cs]e(?:s)?|copying|copyright|notice(?:s)?)(?:[._-][a-z0-9_.-]+)?",leaf):continue
            if size>8*1024**2:continue
            raw=(base/p).read_bytes()
            require(v.sha(raw)==digest,"notice checksum mismatch")
            texts[layer,p]=(raw,digest)
    with tempfile.TemporaryDirectory() as tmp:v.discover(pathlib.Path(root),tool,pathlib.Path(tmp),on_layer=observe)
    rows=[]
    for c in sorted(by_id.values(),key=lambda x:x["id"]):
        if c["kind"].startswith("first-party"):continue
        owned={(f["layer"],f["path"]) for f in c.get("file_evidence",[])}
        candidates=owned & set(texts)
        # Explicit runtime layout associations, not inferred legal sufficiency.
        for key in texts:
            layer,p=key;leaf=pathlib.PurePosixPath(p).name.lower()
            if c["name"]=="Node.js" and (c["location"]==layer or c["location"].startswith(layer+"!/")) and p.lower()=="runtime/node-license.txt":candidates.add(key)
            if c["name"]=="Python" and (c["location"]==layer or c["location"].startswith(layer+"!/")) and p.lower()=="runtime/python-license.txt":candidates.add(key)
            if c["name"]=="7-Zip" and (p.lower() in ("licenses/7-zip/binary-license.txt","licenses/7-zip/source-license.txt","runtime/license.txt")):candidates.add(key)
        declared=c.get("license_declared","NOASSERTION")
        source=[]
        if c["name"]=="7-Zip":
            for l in inv["layers"]:
                for f in l["files"]:
                    if f["path"].lower()=="licenses/7-zip/7z2606-src.7z":source.append(dict(layer=l["layer"],path=f["path"],sha256=f["sha256"]))
        rows.append(dict(component=c["id"],name=c["name"],version=c["version"],declared=declared,normalized=normalize(declared),notice_candidates=[dict(layer=l,path=p,sha256=texts[l,p][1]) for l,p in sorted(candidates)],corresponding_source_candidates=source,status="REVIEW_REQUIRED" if candidates else "MISSING_NOTICE_EVIDENCE",license_concluded="NOASSERTION"))
    return dict(source=verified["source"],run=verified["run"],inventory_sha256=verified["inventory_sha256"],sbom_sha256=verified["sbom_sha256"],components=rows,license_compliance="NOT_ASSESSED",distribution_approval=False),texts
def render(report,texts):
    parts=[b"THIRD PARTY NOTICE CANDIDATES - LEGAL REVIEW REQUIRED\n"]
    for c in report["components"]:
        parts.append((json.dumps(c,ensure_ascii=True,sort_keys=True)+"\n").encode())
        for row in c["notice_candidates"]:
            raw,digest=texts[row["layer"],row["path"]]
            require(v.sha(raw)==row["sha256"]==digest,"notice checksum mismatch")
            parts.extend([b"\n--- ORIGINAL NOTICE BYTES ---\n",raw,b"\n--- END NOTICE ---\n"])
    return b"".join(parts)
def main():
    p=argparse.ArgumentParser()
    for k in ("root","inventory","bom","trust","schemas","output"):p.add_argument(k)
    p.add_argument("--tool");p.add_argument("--runtime-evidence");p.add_argument("--npm-lock");a=p.parse_args()
    def read(x):return v.parse(pathlib.Path(x).read_bytes()) if x else None
    report,texts=collect(a.root,pathlib.Path(a.inventory).read_bytes(),pathlib.Path(a.bom).read_bytes(),read(a.trust),a.schemas,a.tool,read(a.runtime_evidence),read(a.npm_lock))
    out=pathlib.Path(a.output).resolve();require(not out.exists() and not out.is_relative_to(pathlib.Path(a.root).resolve()),"unsafe output")
    import tempfile
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage=pathlib.Path(tmp)/"notices";stage.mkdir()
        (stage/"notice-inventory.json").write_bytes(v.canonical(report));(stage/"THIRD_PARTY_NOTICES.txt").write_bytes(render(report,texts));stage.rename(out)
    print(json.dumps(dict(status="REVIEW_REQUIRED",components=len(report["components"]),distribution_approval=False)))
if __name__=="__main__":main()
