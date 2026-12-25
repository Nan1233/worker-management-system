'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const routes=fs.readFileSync(path.join(__dirname,'../routes/productionTempRoutes.js'),'utf8');
test('GC group read/write preflight permits approved-only roles while retaining service row-level scope checks',()=>{
 assert.ok(routes.includes('permission("REPORT_PENDING_VIEW","REPORT_APPROVED_VIEW"),gcGroupController.get'));
 assert.ok(routes.includes('permission("REPORT_PENDING_EDIT","REPORT_APPROVED_EDIT"),gcGroupController.update'));
 const source=fs.readFileSync(path.join(__dirname,'../services/gcGroupEditService.js'),'utf8');
 assert.ok(source.includes('REPORT_PENDING_EDIT'));
 assert.ok(source.includes('REPORT_APPROVED_EDIT'));
 assert.ok(source.includes('await scope(actor,1'));
 assert.ok(source.includes('canEdit'));
});
