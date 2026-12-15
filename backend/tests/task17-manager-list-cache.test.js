'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {managerListCache,managerListGeneration,publishManagerReportList,invalidateManagerReportLists}=require('../services/managerReportListCache');
test('pending cache invalidates all role/user/date/process variants and fences stale publisher',()=>{
 invalidateManagerReportLists();
 const keys=['manager:pending:manager:1:day14','manager:pending:manager:1:day14-k2','manager:pending:admin:2:day13','manager:approved:manager:1:day14'];
 const old=managerListGeneration();
 for(const key of keys){assert.equal(publishManagerReportList(key,[],old),true);assert.deepEqual(managerListCache.get(key),[]);}
 invalidateManagerReportLists();
 for(const key of keys){assert.equal(managerListCache.get(key),undefined);assert.equal(publishManagerReportList(key,[],old),false);assert.equal(managerListCache.get(key),undefined);}
 assert.equal(publishManagerReportList(keys[0],[{id:2}],managerListGeneration()),true);
 assert.deepEqual(managerListCache.get(keys[0]),[{id:2}]);
 assert.equal(managerListCache.get(keys[1]),undefined);
});
