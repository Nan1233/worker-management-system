const { invalidateDashboardCache } = require('../services/dashboardSummaryCache');
const { requestMeta } = require("./productionTempControllerUtils");
const { deleteTempReport } = require("../services/productionTempDeleteService");
const { invalidateManagerReportLists } = require("../services/managerReportListCache");

const handleDeleteTempReport = async(req,res)=>{try{const reportId=Number(req.params.id);if(!Number.isInteger(reportId)||reportId<=0)return res.status(400).json({success:false,message:"ID báo cáo không hợp lệ"});const reason=String(req.body?.reason||"").trim();if(!reason)return res.status(400).json({success:false,message:"Vui lòng nhập lý do xóa báo cáo"});const result=await deleteTempReport(reportId,Number(req.user.id),req.user.role==="admin",reason,requestMeta(req),req.body?.expected_updated_at ?? null);invalidateDashboardCache();invalidateManagerReportLists();return res.json({success:true,message:"Đã xóa báo cáo",data:result});}catch(error){console.error("DELETE TEMP REPORT ERROR:",error);return res.status(error.status||500).json({success:false,code:error.code,message:error.isPublic?error.message:"Không thể xóa báo cáo"});}};

module.exports = { handleDeleteTempReport };
