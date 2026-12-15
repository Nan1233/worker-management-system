"""Run the exact D5 suite inventory, fail on omissions, skips or count drift."""
import hashlib,json,os,pathlib,subprocess,sys,unittest
HERE=pathlib.Path(__file__).resolve().parent
def require(ok,msg):
    if not ok:raise ValueError(msg)
def flatten(suite):
    for item in suite:
        if isinstance(item,unittest.TestSuite):yield from flatten(item)
        else:yield item
def main():
    platform=sys.argv[1];source=os.environ["GITHUB_SHA"]
    require(platform in ("ubuntu","windows") and platform==("windows" if os.name=="nt" else "ubuntu"),"runner mismatch")
    require(subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()==source,"source checkpoint mismatch")
    matrix=json.loads((HERE/"d5-regression-matrix.json").read_text())
    selected=[x for x in matrix["suites"] if x["runner"]==platform]
    require(selected and len({x["id"] for x in selected})==len(selected),"empty/duplicate suite inventory")
    seen=set();totals=dict(passed=0,failed=0,skipped=0,expected=0,executed=0)
    for item in selected:
        name=item["module"]+("."+item["group"] if item["group"] else "")
        suite=unittest.defaultTestLoader.loadTestsFromName(name)
        ids=[t.id() for t in flatten(suite)]
        require(len(ids)==item["expected"] and not any(x in seen for x in ids) and len(set(ids))==len(ids),"test discovery count/duplicate mismatch: "+name)
        seen.update(ids)
        result=unittest.TextTestRunner(verbosity=2).run(suite)
        failed=len(result.failures)+len(result.errors)+len(result.unexpectedSuccesses)
        skipped=len(result.skipped)+len(result.expectedFailures)
        passed=result.testsRun-failed-skipped
        row=dict(id=item["id"],scope=item["scope"],runner=platform,source=source,expected=item["expected"],executed=result.testsRun,passed=passed,failed=failed,skipped=skipped,tests=ids)
        print("D5_SUITE "+json.dumps(row),flush=True)
        for key in totals:totals[key]+=row[key]
        require(result.wasSuccessful() and failed==0 and skipped==0 and result.testsRun==item["expected"],"suite failed or incomplete: "+name)
    print("D5_TOTAL "+json.dumps(dict(runner=platform,source=source,**totals)),flush=True)
if __name__=="__main__":main()
