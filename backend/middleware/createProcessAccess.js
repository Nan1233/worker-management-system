const { assertActorProcessAccess }=require("../services/processAuthorizationService");

module.exports=function createProcessAccess(selectProcessId){
  return (req,res,next)=>assertActorProcessAccess(req.user,selectProcessId(req))
    .then(()=>next()).catch(next);
};
