const express=require('express');
const router=express.Router();
const registerMasterResourceRoutes=require('./registerMasterResourceRoutes');
const verifyToken=require('../middleware/authMiddleware');
const checkRole=require('../middleware/roleMiddleware');
const permission=require('../middleware/permissionMiddleware');

router.use(verifyToken,checkRole('manager','lead'));
const masterAccess=permission('MASTER_VIEW','MASTER_EDIT');

registerMasterResourceRoutes(router,masterAccess);

module.exports=router;
