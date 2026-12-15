'use strict';
const {createGroupEditService}=require('../services/gcGroupEditService');
const {publicMessage}=require('../utils/httpError');
async function handle(req,res,write){
 try{
  const service=createGroupEditService({db:require('../config/db'),AuditService:require('../services/auditService')});
  const data=await service.access({actor:req.user,workerId:req.params.workerId,requestId:req.query.request_id,patch:write?(req.body||{}):null,req});
  if(write){require('../services/managerReportListCache').invalidateManagerReportLists();require('../services/dashboardSummaryCache').invalidateDashboardCache();}
  return res.json({success:true,data});
 }catch(e){return res.status(e.status||500).json({success:false,code:e.code,message:publicMessage(e,'Không thể xử lý nhóm Gia công')});}
}
exports.get=(req,res)=>handle(req,res,false);
exports.update=(req,res)=>handle(req,res,true);
