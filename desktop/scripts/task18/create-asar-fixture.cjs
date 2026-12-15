const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const fixtureTool=path.join(__dirname,'asar-fixture-tool');
const fixtureRequire=require('node:module').createRequire(path.join(fixtureTool,'package.json'));
const asar=fixtureRequire('@electron/asar');
const assert=require('node:assert/strict');
const version=JSON.parse(fs.readFileSync(path.join(fixtureTool,'node_modules/@electron/asar/package.json'),'utf8')).version;
assert.equal(version,'3.4.1');
const asarRequire=require('node:module').createRequire(fixtureRequire.resolve('@electron/asar'));
assert.equal(typeof asarRequire('minimatch'),'function');
assert.equal(asarRequire('minimatch/package.json').version,'3.1.5');
console.log('ASAR_MINIMATCH_VERSION=3.1.5');
const root=process.argv[2], input=path.join(root,'input');
const files={'main.js':'console.log("fixture")','data.json':'{"fixture":true}','empty.txt':'','nested/tiếng Việt.txt':'unicode','node_modules/@scope/pkg/package.json':'{"name":"@scope/pkg","version":"1.0.0"}','node_modules/@scope/pkg/index.js':'exports.x=1','node_modules/@scope/pkg/node_modules/child/package.json':'{"name":"child","version":"2.0.0"}','node_modules/@scope/pkg/node_modules/child/index.js':'exports.y=2','native.node':Buffer.from([0,255,42,0]),'nested/data.bin':Buffer.from([1,2,3,4])};
if(process.argv.includes('--package-native')){delete files['native.node'];files['node_modules/@scope/pkg/native.node']=Buffer.from([0,255,42,0]);}
const oracle=[];
for(const [name,data] of Object.entries(files)){
  const file=path.join(input,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,data);
  const bytes=fs.readFileSync(file);
  oracle.push({path:name,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),unpacked:name.endsWith('.node')});
}
fs.writeFileSync(path.join(root,'oracle.json'),JSON.stringify(oracle));
(async()=>{await asar.createPackageWithOptions(input,path.join(root,'app.asar'),{unpack:'*.node'});console.log('ASAR_VERSION='+version);console.log('FIXTURE_SHA256='+crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'app.asar'))).digest('hex'));})().catch(e=>{console.error(e);process.exitCode=1});
