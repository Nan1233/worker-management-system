"""Generate documents against externally supplied trust; publish result last."""
import argparse,pathlib,json,tempfile,os
import importlib.util
def load(name):
    spec=importlib.util.spec_from_file_location(name,pathlib.Path(__file__).with_name(name+".py"))
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
v=load("verify-standard-sbom");s=load("package-sbom");e=load("export-cyclonedx")
def main():
    p=argparse.ArgumentParser()
    for n in ("root","output","trust","schemas"):p.add_argument(n)
    for n in ("tool","runtime-evidence","npm-lock"):p.add_argument("--"+n)
    a=p.parse_args();root=pathlib.Path(a.root).resolve();out=pathlib.Path(a.output).resolve()
    v.require(not out.is_relative_to(root),"output inside inventory")
    v.require(not out.exists(),"output must be new")
    trust=v.parse(pathlib.Path(a.trust).read_bytes())
    def optional(path):return v.parse(pathlib.Path(path).read_bytes()) if path else None
    runtime=optional(a.runtime_evidence)
    inv=s.build(root,trust["source"],trust["run"],a.tool,npm_lock=optional(a.npm_lock),runtime_evidence=runtime)
    ib=v.canonical(inv);bb=v.canonical(e.export(inv,ib))
    result=v.verify(root,ib,bb,trust,a.schemas,a.tool,runtime,optional(a.npm_lock))
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        stage=pathlib.Path(tmp)/"output";stage.mkdir()
        for name,data in [("exact-inventory.json",ib),("sbom.cdx.json",bb),("verification-manifest.json",v.canonical(result))]:(stage/name).write_bytes(data)
        stage.rename(out)
    print(json.dumps(result))
if __name__=="__main__":main()
