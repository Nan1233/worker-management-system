const controller=require('../controllers/adminMasterController');
const transferController=require('../controllers/masterDataTransferController');

// Callers provide their own authorization middleware in the original order.
module.exports=function registerMasterResourceRoutes(router,...guards){
  router.get('/transfer/export/:resource',...guards,transferController.export);
  router.post('/transfer/import/:resource',...guards,transferController.import);
  router.get('/:resource',...guards,controller.list);
  router.post('/:resource',...guards,controller.create);
  router.put('/:resource/:id',...guards,controller.update);
  router.delete('/:resource/:id',...guards,controller.remove);
};
