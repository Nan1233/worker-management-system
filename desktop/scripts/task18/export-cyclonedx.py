"""CycloneDX projection of exact inventory. No invented dependency graph."""
import hashlib,json,uuid
def props(**values):
    return [{"name":"ktc:"+k,"value":str(v)} for k,v in sorted(values.items()) if v is not None]
def export(inv,inventory_bytes):
    digest=hashlib.sha256(inventory_bytes).hexdigest()
    root="ktc-bundle:"+digest
    components=[]
    for c in inv["components"]:
        kind=c["kind"]
        typ="library" if kind in ("npm-runtime","embedded-runtime","third-party-native") else "application" if kind in ("runtime","first-party","installer-component") else "data" if kind in ("distribution-material","first-party-fixture","first-party-resource-review") else "file"
        row={"type":typ,"name":c["name"],"bom-ref":c["id"],"properties":props(kind=kind,location=c["location"],version_status=c["version_status"],version_reason=c.get("version_reason"),license_declared=c["license_declared"],license_concluded=c["license_concluded"])}
        if c.get("version") and c["version_status"]=="verified":row["version"]=c["version"]
        elif c.get("version"):row["properties"]+=props(reported_version=c["version"])
        if c.get("upstream") and c["upstream"].startswith(("https://","http://")):row["externalReferences"]=[{"type":"other","url":c["upstream"]}]
        components.append(row)
    return {"bomFormat":"CycloneDX","specVersion":"1.6","version":1,"serialNumber":"urn:uuid:"+str(uuid.uuid5(uuid.NAMESPACE_URL,root)),"metadata":{"component":{"type":"application","name":"KTC Task18 acceptance bundle","bom-ref":root},"properties":props(source=inv["source"],run=inv["run"],exact_inventory_sha256=digest,dependency_graph="unknown")},"components":components}
