const express = require("express");
const router = express.Router();
const { getReportDates,getReportsByDate,updateReport,deleteReport } = require("../controllers/productionController");
const { getReportDetail, restoreVersion } = require("../controllers/productionReportDetailController");
const { dispatchExcelSync } = require("../controllers/excelEditSyncDispatchController");
const managerApprovedReportsController = require("../controllers/managerApprovedReportsController");
const verifyToken = require("../middleware/authMiddleware");
const checkRole = require("../middleware/roleMiddleware");
const permission = require("../middleware/permissionMiddleware");
const { expensiveUserLimiter } = require("../middleware/rateLimiters");
const notifyWorkerOnApprovedEdit = require("../middleware/notifyWorkerOnApprovedEdit");
const approvedReportEditLock = require("../middleware/approvedReportEditLock");

router.get("/dates",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_VIEW"),getReportDates);
router.get("/by-date",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_VIEW"),getReportsByDate);
router.get("/",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_VIEW"),managerApprovedReportsController.getApprovedReports);

router.post("/excel-sync",verifyToken,checkRole("admin","manager"),permission("EXCEL_DB_SYNC"),expensiveUserLimiter,dispatchExcelSync);

const gcGroupController=require('../controllers/gcGroupAccountingController');
router.get("/gc-groups/:workerId",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_VIEW"),gcGroupController.get);
router.put("/gc-groups/:workerId",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_EDIT"),gcGroupController.update);
router.get("/:id",verifyToken,checkRole("admin","admin_ops","manager","lead","worker"),(req,res,next)=>permission(req.user.role==="worker"?"WORKER_HISTORY":"REPORT_APPROVED_VIEW")(req,res,next),getReportDetail);

router.post("/:id/versions/:versionNo/restore",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_EDIT"),approvedReportEditLock,restoreVersion);
const ensureApprovedEditReason=(req,res,next)=>{if(!req.body||typeof req.body!=="object")req.body={};const reason=String(req.body.reason||req.body.change_reason||"").trim();if(!reason)return res.status(422).json({success:false,code:"CHANGE_REASON_REQUIRED",message:"Vui lòng nhập lý do chỉnh sửa báo cáo đã duyệt"});req.body.reason=reason.slice(0,500);return next();};
router.put("/:id",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_APPROVED_EDIT"),ensureApprovedEditReason,approvedReportEditLock,notifyWorkerOnApprovedEdit,updateReport);
router.delete("/:id",verifyToken,checkRole("admin","admin_ops","manager","lead"),permission("REPORT_DELETE"),deleteReport);
module.exports=router;
