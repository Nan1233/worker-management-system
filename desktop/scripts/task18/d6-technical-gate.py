"""Fail closed on absent or stale scoped technical authorization."""
import json,pathlib,re,sys
def require(ok,msg):
    if not ok:raise ValueError(msg)
def check(review,tree,workflow,rc,event="push",retain=False,publish=False):
    require(event=="push" and retain is False and publish is False,"BLOCK_D6_DISTRIBUTION")
    require(review.get("status")=="APPROVED" and all(review.get(k) is True for k in ("public_runner_processing_authorized","zero_cost_verified","sensitive_log_review")) and isinstance(review.get("review_evidence"),str) and bool(review["review_evidence"].strip()),"BLOCK_D6_TECHNICAL_AUTHORIZATION")
    for key,value in (("reviewed_desktop_tree",tree),("reviewed_workflow_blob",workflow),("reviewed_rc_sha",rc)):
        require(isinstance(value,str) and re.fullmatch("[a-f0-9]{40}",value) and review.get(key)==value,"BLOCK_D6_REVIEWED_INPUT_CHANGED")
if __name__=="__main__":
    path,tree,workflow,rc,event=sys.argv[1:]
    check(json.loads(pathlib.Path(path).read_text()),tree,workflow,rc,event)
    print("D6_AUTHORIZATION_GATE_PASS")
