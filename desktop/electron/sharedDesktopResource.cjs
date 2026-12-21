'use strict';
const fs=require('node:fs');
const path=require('node:path');
function loadSharedResource(name) {
 if (!['productionMetricPrimitives.cjs','reportDetailNormalizer.cjs'].includes(name)) throw new Error('Invalid shared resource');
 const packaged=path.join(process.resourcesPath,'shared',name);
 return fs.existsSync(packaged) ? require(packaged) : require('../../shared/'+name);
}
module.exports={loadSharedResource};
