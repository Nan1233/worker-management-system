"""Bootstrap exact upstream schema bytes once; validate offline thereafter."""
import hashlib,json,pathlib,urllib.request,urllib.error,sys
from jsonschema.exceptions import ValidationError
from jsonschema import Draft7Validator
from referencing import Registry,Resource
HERE=pathlib.Path(__file__).parent
PIN=json.loads((HERE/"cyclonedx-upstream.json").read_text())
def require(ok,msg):
    if not ok:raise ValueError(msg)
def digest(data):return hashlib.sha256(data).hexdigest()
def check(name,data):
    pin=PIN["files"][name]
    require(len(data)==pin["bytes"],"schema byte length mismatch")
    require(digest(data)==pin["sha256"],"schema SHA256 mismatch")
    require(hashlib.sha1(("blob %d\0"%len(data)).encode()+data).hexdigest()==pin["blob"],"schema upstream blob mismatch")
def bootstrap(dest):
    dest.mkdir()
    lock=dict(revision=PIN["revision"],files={})
    for name,pin in PIN["files"].items():
        with urllib.request.urlopen(pin["url"],timeout=30) as response:data=response.read(pin["bytes"]+1)
        check(name,data);(dest/name).write_bytes(data)
        lock["files"][name]=dict(pin,sha256=digest(data))
    # Preserve upstream notices alongside verbatim schema bytes.
    for name in ("LICENSE","NOTICE"):
        url="https://raw.githubusercontent.com/CycloneDX/specification/"+PIN["revision"]+"/"+name
        try:
            with urllib.request.urlopen(url,timeout=30) as response:data=response.read(1024*1024)
        except urllib.error.HTTPError as e:
            if name=="NOTICE" and e.code==404:continue
            raise
        (dest/name).write_bytes(data)
        lock.setdefault("notices",{})[name]=dict(url=url,sha256=digest(data),bytes=len(data))
    require(lock.get("notices")==PIN["notices"],"upstream notices mismatch")
    (dest/"schema-lock.json").write_text(json.dumps(lock,indent=2),encoding="utf-8")
    print("SCHEMA_LOCK "+json.dumps(lock,sort_keys=True))
def validate(document,directory):
    directory=pathlib.Path(directory)
    lock=json.loads((directory/"schema-lock.json").read_text(encoding="utf-8"))
    require(lock["revision"]==PIN["revision"] and set(lock["files"])==set(PIN["files"]),"schema lock mismatch")
    require(lock.get("notices")==PIN["notices"],"schema notices lock mismatch")
    for name,pin in PIN["notices"].items():
        data=(directory/name).read_bytes()
        require(len(data)==pin["bytes"] and digest(data)==pin["sha256"],"schema notice checksum mismatch")
    registry=Registry();schemas={}
    for name,pin in PIN["files"].items():
        data=(directory/name).read_bytes();check(name,data)
        require(lock["files"][name]==dict(pin,sha256=digest(data)),"schema lock checksum mismatch")
        obj=json.loads(data);schemas[name]=obj
        registry=registry.with_resource(obj["$id"],Resource.from_contents(obj))
    def refs(node):
        if isinstance(node,dict):
            if "$ref" in node:
                ref=node["$ref"].split("#",1)[0]
                require(not ref or ref in PIN["files"],"external schema reference outside allowlist")
            for value in node.values():refs(value)
        elif isinstance(node,list):
            for value in node:refs(value)
    for obj in schemas.values():refs(obj)
    require(document.get("bomFormat")=="CycloneDX" and document.get("specVersion")=="1.6","unsupported SBOM version")
    try:
        Draft7Validator(schemas["bom-1.6.schema.json"],registry=registry).validate(document)
    except ValidationError as exc:
        raise ValueError("CycloneDX schema validation failed: "+exc.message) from exc
if __name__=="__main__":bootstrap(pathlib.Path(sys.argv[1]))
