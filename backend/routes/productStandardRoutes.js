const express=require("express");
const router=express.Router();
const controller=require("../controllers/productStandardController");
const verifyToken=require("../middleware/authMiddleware");
const permission=require("../middleware/permissionMiddleware");
const checkRole=require("../middleware/roleMiddleware");
const processAccess=require("../middleware/productStandardProcessAccess");

router.get("/resolve",verifyToken,checkRole("admin","admin_ops","manager","lead","worker"),permission("MASTER_VIEW","WORKER_ENTRY"),processAccess,controller.resolveProductStandard);
router.get("/",verifyToken,checkRole("admin","admin_ops","manager","lead","worker"),permission("MASTER_VIEW","WORKER_ENTRY"),processAccess,controller.getProductStandards);
module.exports=router;
