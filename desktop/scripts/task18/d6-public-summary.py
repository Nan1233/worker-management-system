import json,pathlib,re,sys
root=pathlib.Path(sys.argv[1])
def read(p):return json.loads(p.read_text(encoding="utf-8-sig"))
m=read(root/"d6-stage/verification-manifest.json")
c=read(root/"d6-inputs/capture-summary.json")
out={"status":"VERIFIED","scope":"SAME_RUN_TECHNICAL_ONLY","distribution_approval":False}
if m["status"]!="VERIFIED" or m["trust_scope"]!="SAME_RUN_TECHNICAL_ONLY":raise ValueError("summary status")
for k in ("source","run","inventory_sha256","sbom_sha256"):
    val=m[k];pattern={"source":"[a-f0-9]{40}","run":"[0-9]+"}.get(k,"[a-f0-9]{64}")
    if not isinstance(val,str) or not re.fullmatch(pattern,val):raise ValueError("summary identity")
    out[k]=val
for k in ("files","components"):
    if type(m[k]) is not int or m[k]<0:raise ValueError("summary count")
    out[k]=m[k]
for k in ("layers","physical_entries","physical_bytes","runtime_claims"):
    if type(c[k]) is not int or c[k]<0:raise ValueError("summary count")
    out[k]=c[k]
import hashlib
out["manifest_sha256"]=hashlib.sha256((root/"d6-stage/verification-manifest.json").read_bytes()).hexdigest()
print("D6_PUBLIC_SUMMARY "+json.dumps(out,sort_keys=True))
