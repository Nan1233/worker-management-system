'use strict';
// Validation only. The API and database are owned by this process; no remote
// backend configuration is accepted. No production credentials or SQL driver.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
let active = null;
const fail = reason => { throw Object.assign(new Error('TASK18_ISOLATION_BLOCKED: ' + reason), {code:'TASK18_ISOLATION_BLOCKED'}); };
function requested(pkg, env, packaged) {
  const flag = env.KTC_TASK18_ACCEPTANCE;
  if (pkg.ktcAcceptanceProfile !== undefined && pkg.ktcAcceptanceProfile !== true) fail('invalid package metadata');
  if (flag !== undefined && flag !== '1') fail('invalid acceptance flag');
  if (flag && packaged && pkg.ktcAcceptanceProfile !== true) fail('ordinary packaged profile cannot opt in');
  const enabled = pkg.ktcAcceptanceProfile === true || flag === '1';
  if (env.KTC_TASK18_RUNTIME_TEST !== undefined && (!enabled || (packaged && pkg.ktcTask18Package !== true) || env.KTC_TASK18_RUNTIME_TEST !== '1')) fail('runtime test requires explicit source acceptance');
  if (pkg.ktcTask18Package !== undefined && (pkg.ktcTask18Package !== true || !packaged || pkg.ktcAcceptanceProfile !== true || pkg.ktcDeploymentEnvironment !== 'acceptance')) fail('invalid dedicated package');
  if (env.KTC_TASK18_PHASE !== undefined && (!packaged || pkg.ktcTask18Package !== true || !['initial','restart','upgrade','failed-upgrade','rollback'].includes(env.KTC_TASK18_PHASE))) fail('invalid phase');
  if (env.KTC_TASK18_SESSION !== undefined && (!packaged || pkg.ktcTask18Package !== true || !/^[a-f0-9]{32}$/.test(env.KTC_TASK18_SESSION))) fail('invalid persistent session');
  if (packaged && enabled && (pkg.ktcTask18Package !== true || !env.KTC_TASK18_SESSION || env.KTC_TASK18_RUNTIME_TEST !== '1' || !env.KTC_TASK18_PHASE || ![1,2].includes(pkg.ktcTask18Schema))) fail('dedicated package requires explicit isolated runtime session');
  if (env.KTC_TASK18_SOURCE_RESTART !== undefined && (!enabled || packaged || env.KTC_TASK18_RUNTIME_TEST !== '1' || !/^[a-f0-9]{32}:(initial|restart)$/.test(env.KTC_TASK18_SOURCE_RESTART))) fail('invalid source restart session');
  if(env.KTC_TASK18_REAL_UI !== undefined && (env.KTC_TASK18_REAL_UI!=='1'||!enabled||packaged||env.KTC_TASK18_RUNTIME_TEST!=='1'||env.KTC_TASK18_SOURCE_RESTART))fail('invalid real UI mode');
  if (enabled) {
    if (pkg.ktcStoreDistribution === true || pkg.ktcBundledFrontend === true) fail('incompatible package');
    for (const key of ['KTC_DESKTOP_ENV','KTC_API_URL','KTC_WEB_ORIGIN','KTC_EXPORT_ROOT','KTC_GIA_CONG_SAMPLE_ROOT','KTC_GIA_CONG_SAMPLE_MIRROR','KTC_AUTO_EXCEL_SYNC','KTC_TASK18_ROOT','KTC_TASK18_DATABASE','KTC_TASK18_API','DATABASE_URL','TIDB_DATABASE_URL','MYSQL_URL','DB_HOST','DB_NAME','DB_DATABASE']) {
      if (Object.prototype.hasOwnProperty.call(env,key)) fail('external configuration: '+key);
    }
  }
  return enabled;
}
const equal = (a,b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
function localAbsolute(p) {
  if (!path.isAbsolute(p) || /^[\\/]{2}/.test(p) || (process.platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(p))) fail('non-local path');
  if (process.platform === 'win32' && !equal(path.parse(p).root, path.parse(process.env.SystemRoot || 'C:\\Windows').root)) fail('non-system drive');
  return p;
}
function canonical(p) { return localAbsolute(fs.realpathSync.native(localAbsolute(p))); }
function inspect(p, directory) {
  const s=fs.lstatSync(p);
  if (s.isSymbolicLink() || (directory ? !s.isDirectory() : !s.isFile()) || (!directory && s.nlink !== 1)) fail('link or unexpected file type');
  if (!equal(canonical(p),path.resolve(p))) fail('non-canonical path');
}
function createAcceptance({persistent=false, kind, session, schema=1, phase='initial',sourceRestart=false}={}) {
  if(sourceRestart && (!persistent || kind!=='source' || schema!==1 || !['initial','restart'].includes(phase))) fail('invalid source restart');
  const temp=canonical(os.tmpdir());
  if(persistent && (!(sourceRestart?['source']:['setup','portable']).includes(kind)||!/^[a-f0-9]{32}$/.test(session||''))) fail('invalid persistent identity');
  const root=persistent?path.join(temp,(sourceRestart?'ktc-task18-source-restart-':'ktc-task18-package-'+kind+'-')+session):fs.mkdtempSync(path.join(temp,'ktc-task18-'));
  const journal=require('./recovery-journal.cjs');
  const existing=persistent && journal.exists(root);
  if(![1,2].includes(schema)||(!persistent&&schema!==1))fail('unsupported schema');
  if(persistent && (!['initial','restart','upgrade','failed-upgrade','rollback'].includes(phase)||(phase==='initial')===existing))fail('phase/root mismatch');
  if(persistent && !existing)fs.mkdirSync(root);
  inspect(root,true);
  const marker=path.join(root,'acceptance-owner.json');
  let identity;
  if(existing){inspect(marker,false);identity=JSON.parse(fs.readFileSync(marker,'utf8'));if(identity.kind!==kind||identity.session!==session||identity.schema!==1||!/^[a-f0-9-]{36}$/.test(identity.id))fail('persistent owner mismatch');}
  else{identity={kind:persistent?kind:'source',session:persistent?session:null,schema:1,id:randomUUID()};fs.writeFileSync(marker,JSON.stringify(identity),{flag:'wx'});}
  const nonce=randomUUID();
  const release=journal.acquire(root);
  let db;
  try {
  if(persistent && journal.pending(root))fail('restore pending; offline recovery required');
  const dirs=Object.fromEntries(['UserData','Cache','GPUCache','Documents','exports','logs','crashDumps','temp','imports'].map(n=>[n,path.join(root,n)]));
  for(const dir of Object.values(dirs)){if(!existing)fs.mkdirSync(dir);inspect(dir,true);}
  const database=path.join(root,'disposable.sqlite');
  // Exclusive creation prevents reuse of any pre-existing database.
  if(!existing)fs.closeSync(fs.openSync(database,'wx',0o600));
  inspect(database,false);
  const assertSidecars=()=>{for(const suffix of ['-wal','-shm','-journal'])if(journal.exists(database+suffix))inspect(database+suffix,false);};
  assertSidecars();
  const {DatabaseSync}=require('node:sqlite');
  db=new DatabaseSync(database);
  if(!existing){
    db.exec('CREATE TABLE acceptance_identity (id TEXT PRIMARY KEY); CREATE TABLE synthetic_reports (id INTEGER PRIMARY KEY, output REAL NOT NULL);');
    db.prepare('INSERT INTO acceptance_identity VALUES (?)').run(identity.id);
    db.prepare('INSERT INTO synthetic_reports VALUES (?,?)').run(18001,190);
  }else if(db.prepare('SELECT id FROM acceptance_identity').get()?.id!==identity.id)fail('persistent database identity mismatch');
  const business = require('./task18SyntheticBusiness.cjs').createBusiness(db,nonce,{existing});
  if(persistent){require('./task18Schema.cjs').prepare(db,{existing,schema,phase});}
  if(db.prepare('PRAGMA user_version').get().user_version!==schema)fail('persistent schema mismatch');
  let origin=null, closed=false;
  let importSelection=null, previewOffset=0;
  const runtimeTest = process.env.KTC_TASK18_RUNTIME_TEST === '1';
  function selectImport(file){if(!runtimeTest)fail('runtime test control disabled');assertPath(file);if(path.dirname(file)!==dirs.imports)fail('import selection outside imports');importSelection=file;}
  function takeImport(){if(!runtimeTest)fail('runtime test control disabled');const file=importSelection;importSelection=null;if(!file)fail('no selected import');assertPath(file);return file;}
  function advancePreviewClock(){if(!runtimeTest)fail('runtime test control disabled');previewOffset+=600001;}
  function previewNow(){return Date.now()+previewOffset;}
  function assertPath(candidate) {
    if(closed) fail('closed session');
    const raw=localAbsolute(candidate);
    const resolved=path.resolve(raw), relative=path.relative(root,resolved);
    if (!equal(raw,resolved) || relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) fail('path outside session');
    inspect(root,true);
    let current=root;
    for (const [i,part] of relative.split(path.sep).filter(Boolean).entries()) {
      current=path.join(current,part);
      if (!fs.existsSync(current)) {
        // A dangling link must not look like a new file.
        try {fs.lstatSync(current);fail('dangling link');} catch(e){if(e.code!=='ENOENT')throw e;}
        continue;
      }
      const stat=fs.lstatSync(current);
      inspect(current,stat.isDirectory());
    }
    return resolved;
  }
  function assertTree(folder=root) {
    assertPath(folder);
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
      const target=path.join(folder,entry.name);
      assertPath(target);
      if(entry.isDirectory())assertTree(target);
    }
  }
  function assertDatabase() {
    assertPath(database);assertSidecars();
    if(!fs.existsSync(database))fail('database missing');
    if(db.prepare('PRAGMA user_version').get().user_version!==schema)fail('schema changed');
    const rows=db.prepare('PRAGMA database_list').all();
    if(rows.length!==1 || rows[0].name!=='main' || !equal(canonical(rows[0].file),database) ||
       db.prepare('SELECT id FROM acceptance_identity').get()?.id!==identity.id) fail('database identity mismatch');
    return true;
  }
  function assertUrl(raw, apiOnly=true) {
    if (!origin || closed) fail('API not active');
    let u;try{u=new URL(raw);}catch{fail('invalid URL');}
    if(u.origin!==origin || u.username || u.password || u.hash || !String(raw).startsWith(origin+'/') ||
       (apiOnly && !u.pathname.startsWith('/api/'))) fail('URL outside loopback API');
    return u;
  }
  const realUI=process.env.KTC_TASK18_REAL_UI==='1';
  const ui=realUI?require('./task18RealUi.cjs').create({db,token:business.token,nonce}):null;
  const server=http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    if(req.socket.remoteAddress!=='127.0.0.1' || req.headers.host!==new URL(origin).host){res.writeHead(403).end();return;}
    try{
      assertDatabase();
      if(ui && !req.url.startsWith('/api/')){return ui.staticFile(req,res);}
      if(req.method==='GET' && req.url==='/'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><title>KTC Task18 isolated</title><h1>Task18 isolated validation</h1>');return;
      }
      if(req.headers['x-ktc-task18-session']!==nonce){res.writeHead(403).end();return;}
      if(req.method==='GET' && req.url==='/api/health'){
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({isolated:true,database:'disposable.sqlite',session:nonce,reportCount:db.prepare('SELECT COUNT(*) AS n FROM synthetic_reports').get().n}));return;
      }
      if(ui && await ui.handle(req,res))return;
      await business.handle(req,res);
    }catch{res.writeHead(503).end();}
  });
  async function listen(){
    if(closed||origin)fail('invalid server state');
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.removeListener('error',reject);resolve();});});
    const address=server.address();
    if(address.address!=='127.0.0.1')fail('API bind mismatch');
    origin='http://127.0.0.1:'+address.port;
    const response=await request(origin+'/api/health');
    const body=await response.json();
    if(response.status!==200 || body.session!==nonce || body.isolated!==true || body.reportCount!==1)fail('API identity mismatch');
    return {environment:'acceptance',frontendUrl:origin,apiUrl:origin+'/api'};
  }
  async function request(raw,options={}){
    const u=assertUrl(raw);
    assertDatabase();
    const headers={...options.headers,'x-ktc-task18-session':nonce};
    // Direct numeric loopback socket, no proxy, no DNS, no redirects.
    return new Promise((resolve,reject)=>{
      const req=http.request({hostname:'127.0.0.1',port:u.port,path:u.pathname+u.search,method:options.method||'GET',headers,signal:options.signal,agent:false},res=>{
        const chunks=[];let size=0;
        if(res.statusCode>=300&&res.statusCode<400){res.destroy();reject(new Error('TASK18 redirect blocked'));return;}
        res.on('data',b=>{size+=b.length;if(size>32*1024*1024){res.destroy();reject(new Error('TASK18 response limit'));}else chunks.push(b);});
        res.on('error',reject);
        res.on('end',()=>resolve(new Response([204,205,304].includes(res.statusCode)?null:Buffer.concat(chunks),{status:res.statusCode,headers:res.headers})));
      });
      req.on('error',reject);req.setTimeout(10000,()=>req.destroy(new Error('TASK18 API timeout')));req.end(options.body);
    });
  }
  async function close(){if(closed)return;closed=true;await new Promise(resolve=>server.close(()=>resolve()));try{db.close();}finally{release();}}
  return Object.freeze({root,persistent,kind,existing,schema,phase,identity:Object.freeze(identity),dirs:Object.freeze(dirs),database,rendererHeaders:raw=>{assertUrl(raw);return {'x-ktc-task18-session':nonce};},assertPath,assertTree,assertDatabase,assertUrl,listen,request,close,runtimeTest,selectImport,takeImport,advancePreviewClock,previewNow,testToken:()=>{if(!runtimeTest)fail('runtime test control disabled');return business.token;},expireToken:()=>{if(!runtimeTest)fail('runtime test control disabled');business.expire();}});
  } catch(error) {try{db?.close();}finally{release();}throw error;}
}
function activate(options){if(active)fail('duplicate activation');active=createAcceptance(options);return active;}
function getAcceptance(){return active;}
module.exports={requested,createAcceptance,activate,getAcceptance};
