const express=require("express");
const router=express.Router();
const verifyToken=require("../middleware/authMiddleware");
const permission=require("../middleware/permissionMiddleware");
const checkRole=require("../middleware/roleMiddleware");
const controller=require("../controllers/deductionController");
const createProcessAccess=require("../middleware/createProcessAccess");

const processAccess=createProcessAccess(req=>req.params.id);

router.get("/processes/:id/deductions",verifyToken,checkRole("admin","admin_ops","manager","lead","worker"),permission("MASTER_VIEW","WORKER_ENTRY"),processAccess,controller.getDeductionsByProcess);
module.exports=router;
