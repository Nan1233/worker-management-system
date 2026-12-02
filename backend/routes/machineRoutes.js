const express=require("express");
const router=express.Router();
const machineController=require("../controllers/machineController");
const verifyToken=require("../middleware/authMiddleware");
const permission=require("../middleware/permissionMiddleware");
const checkRole=require("../middleware/roleMiddleware");
const createProcessAccess=require("../middleware/createProcessAccess");

const processAccess=createProcessAccess(req=>req.query.process_id);

router.get("/",verifyToken,checkRole("admin","admin_ops","manager","lead","worker"),permission("MASTER_VIEW","WORKER_ENTRY"),processAccess,machineController.getMachines);
module.exports=router;
