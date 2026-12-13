'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('EP historical note-only route sends only note through existing versioned model',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../controllers/productionTempManagementController.js'),'utf8');
 const start=source.indexOf('const noteOnlyEp ='),end=source.indexOf('const explicitK2',start);
 assert.ok(start>0&&end>start);const block=source.slice(start,end);
 assert.match(block,/current.status === 'pending'/);
 assert.match(block,/expected_updated_at/);
 assert.match(block,/\{note:String\(req.body.note/);
 assert.match(block,/ProductionTemp.updateReport/);
 const model=fs.readFileSync(path.join(__dirname,'../models/productionTempUpdateModel.js'),'utf8');
 assert.match(model,/if \(!noteOnlyEp\) await checkDailyHours/);
});
