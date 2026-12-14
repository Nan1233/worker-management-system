const profile = require('../utils/submitProfiler');
const express = require("express");

const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const checkRole = require("../middleware/roleMiddleware");
const permission = require("../middleware/permissionMiddleware");
const notifyWorkerOnTempEdit = require("../middleware/notifyWorkerOnTempEdit");
const leadPendingReportEditScope = require("../middleware/leadPendingReportEditScope");
const controller = require("../controllers/productionTempController");
const validate = require("../middleware/validateRequest");
const { workerReportLimiter } = require("../middleware/rateLimiters");
const { getDailyHours } = require("../controllers/productionDailyHoursController");
const { handleDeleteTempReport } = require("../controllers/productionTempDeleteController");

const { invalidateManagerReportLists } = require("../services/managerReportListCache");
const proposalController = require("../controllers/reportEditProposalController");

const productionTempValidation = validate({ process_id:{required:true,type:"positiveInt"}, work_date:{required:true,type:"date"}, shift:{required:true,type:"string",maxLength:20}, machine_no:{required:false,type:"string",nullable:true,maxLength:100}, product_name:{required:false,type:"string",nullable:true,maxLength:150} });

router.post("/", authMiddleware, workerReportLimiter, profile.wrap("role", checkRole("worker")), profile.wrap("permission", permission("WORKER_ENTRY")), profile.wrap("request_validation", productionTempValidation), controller.createTempReport);
router.post("/check-similar", authMiddleware, checkRole("worker"), permission("WORKER_ENTRY"), productionTempValidation, controller.checkSimilarReport);
router.get("/my", authMiddleware, checkRole("worker"), permission("WORKER_HISTORY"), controller.getMyTempReports);
router.get("/daily-hours", authMiddleware, checkRole("worker"), permission("WORKER_ENTRY"), getDailyHours);
router.get("/pending", authMiddleware, checkRole("admin", "admin_ops", "manager", "lead"), permission("REPORT_PENDING_VIEW"), controller.getPendingReports);
router.get("/approved", authMiddleware, checkRole("admin", "admin_ops", "manager", "lead"), permission("REPORT_APPROVED_VIEW"), controller.getApprovedReports);
router.get("/dates", authMiddleware, checkRole("admin", "admin_ops", "manager", "lead"), permission("REPORT_PENDING_VIEW"), controller.getTempDates);
router.get("/by-date", authMiddleware, checkRole("admin", "admin_ops", "manager", "lead"), permission("REPORT_PENDING_VIEW"), controller.getTempReportsByDate);

router.get("/edit-proposals", authMiddleware, checkRole("admin", "manager", "lead"), permission("REPORT_APPROVE"), proposalController.listProposals);

router.post("/edit-proposals", authMiddleware, checkRole("admin", "manager", "lead"), permission("REPORT_APPROVE"), proposalController.createProposal);

router.put("/edit-proposals/:id", authMiddleware, checkRole("admin", "manager", "lead"), permission("REPORT_APPROVE"), proposalController.updateProposal);

router.post("/edit-proposals/:id/review", authMiddleware, checkRole("manager","admin","lead"), permission("REPORT_APPROVE"), proposalController.reviewProposal);

router.delete("/edit-proposals/:id", authMiddleware, checkRole("admin", "manager", "lead"), permission("REPORT_APPROVE"), proposalController.deleteProposal);

const reviewIdsRules={required:true,type:"array",itemType:"positiveInt",minItems:1,maxItems:100,unique:true};
router.post("/approve-selected",authMiddleware,checkRole("admin","admin_ops","manager","lead"),validate({ids:reviewIdsRules}),permission("REPORT_APPROVE"),controller.approveSelectedReports);
router.post("/reject-selected",authMiddleware,checkRole("admin","admin_ops","manager","lead"),validate({ids:reviewIdsRules,reason:{required:true,type:"string",minLength:2,maxLength:500}}),permission("REPORT_APPROVE"),controller.rejectSelectedReports);
router.post("/approve",authMiddleware,checkRole("admin","admin_ops","manager","lead"),validate({ids:reviewIdsRules}),permission("REPORT_APPROVE"),controller.approveSelectedReports);
router.post("/:id/request-edit",authMiddleware,checkRole("admin","manager","lead"),permission("REPORT_APPROVE"),proposalController.requestEdit);
const gcGroupController=require('../controllers/gcGroupAccountingController');
router.get("/gc-groups/:workerId",authMiddleware,checkRole("admin","manager","lead"),permission("REPORT_PENDING_VIEW"),gcGroupController.get);
router.put("/gc-groups/:workerId",authMiddleware,checkRole("admin","manager","lead"),permission("REPORT_PENDING_EDIT"),gcGroupController.update);
router.get("/:id", authMiddleware, checkRole("admin", "admin_ops", "manager", "lead", "worker"), (req,res,next)=>permission(req.user.role==="worker"?"WORKER_HISTORY":"REPORT_PENDING_VIEW")(req,res,next), controller.getTempReportDetail);
router.get("/:id/logs",authMiddleware,checkRole("admin","admin_ops","manager","lead"),permission("AUDIT_VIEW"),controller.getReportActionLogs);

const denyAdminOpsPendingEdit = (req,res,next) => String(req.user?.role||"").toLowerCase() === "admin_ops"
  ? res.status(403).json({success:false,code:"ROLE_SCOPE_FORBIDDEN",message:"Admin vận hành không được sửa báo cáo đang chờ duyệt"})
  : next();

router.put("/:id",authMiddleware,checkRole("admin","admin_ops","manager","lead","worker"),denyAdminOpsPendingEdit,validate({id:{in:"params",required:true,type:"positiveInt"}}),(req,res,next)=>permission(req.user.role==="worker"?"WORKER_ENTRY":"REPORT_PENDING_EDIT")(req,res,next),leadPendingReportEditScope,notifyWorkerOnTempEdit,controller.updateTempReport);

router.delete("/:id",authMiddleware,checkRole("admin","manager","lead"),permission("REPORT_DELETE"),handleDeleteTempReport);

router.invalidateManagerReportLists = invalidateManagerReportLists;
module.exports = router;
