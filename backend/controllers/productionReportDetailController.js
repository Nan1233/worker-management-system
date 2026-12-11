const { getReportById } = require("./productionController");
const { restoreApprovedReportVersion } = require("../services/approvedReportEditService");
const { publicMessage } = require("../utils/httpError");
const db = require("../config/db");
const ProductionTemp = require("../models/productionTempModel");

const { fillApprovedReportSourceFallback } = require("../services/approvedReportSourceFallbackService");

const getReportDetail=async(req,res,next)=>{
  const reportId=Number(req.params.id);
  if(!Number.isInteger(reportId)||reportId<=0)return res.status(400).json({success:false,message:"ID báo cáo không hợp lệ"});
  if(String(req.user?.role||"").toLowerCase()==="worker"){
    try{
      const [approvedRows]=await db.promise().query("SELECT id FROM production_reports WHERE id=? LIMIT 1",[reportId]);
      if(!approvedRows?.length){
        const tempReport=await ProductionTemp.getDetail(reportId);
        if(!tempReport)return res.status(404).json({success:false,message:"Không tìm thấy báo cáo"});
        if(Number(tempReport.worker_id)!==Number(req.user?.worker_id))return res.status(403).json({success:false,message:"Bạn không có quyền xem báo cáo này"});
        return res.json({success:true,data:tempReport});
      }
    }catch(error){console.error("GET WORKER REPORT DETAIL FALLBACK ERROR:",error);return res.status(error.status||500).json({success:false,message:publicMessage(error,"Không thể lấy chi tiết báo cáo")});}
    return getReportById(req,res,next);
  }

  const captured={statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
  try{
    await getReportById(req,captured,next);
    if(captured.statusCode>=400||!captured.body?.success)return res.status(captured.statusCode||500).json(captured.body||{success:false,message:"Không thể lấy chi tiết báo cáo"});
    const data=captured.body.data||{};
    await fillApprovedReportSourceFallback(data);
    return res.status(captured.statusCode).json(captured.body);
  }catch(error){console.error("GET APPROVED DETAIL WITH SOURCE TEMP FALLBACK ERROR:",error);return res.status(error.status||500).json({success:false,message:publicMessage(error,"Không thể lấy chi tiết báo cáo")});}
};

const restoreVersion=async(req,res)=>{const reportId=Number(req.params.id);const versionNo=Number(req.params.versionNo);try{const body=req.body&&typeof req.body==="object"?req.body:{};const expectedUpdatedAt=body.expected_updated_at||null;const reason=String(body.reason||body.change_reason||"").trim()||"Khôi phục phiên bản báo cáo đã duyệt";const result=await restoreApprovedReportVersion({reportId,versionNo,reason,userId:req.user.id,actor:req.user,req,expectedUpdatedAt});let excelSync={status:"disabled"};if(require("../utils/featureFlags").envEnabled("ENABLE_SERVER_HEAVY_EXCEL")&&require("../utils/featureFlags").envEnabled("ENABLE_EXCEL_EXPORT_WORKER")){try{await require("../services/excelExportJobQueue").enqueueMonthlyDates([result.before.work_date,result.report.work_date],req.user?.id);excelSync={status:"queued"};}catch(error){console.error("APPROVED_REPORT_EXCEL_ENQUEUE_FAILED",{reportId,code:error?.code||null});excelSync={status:"failed",code:"EXCEL_SYNC_ENQUEUE_FAILED"};}}return res.json({success:true,message:"Khôi phục phiên bản thành công",data:result,excel_sync:excelSync});}catch(error){console.error("RESTORE APPROVED REPORT VERSION ERROR:",error);return res.status(error.status||500).json({success:false,code:error.code,message:publicMessage(error,"Không thể khôi phục phiên bản báo cáo"),errors:error.details});}};

module.exports = { getReportDetail, restoreVersion };
