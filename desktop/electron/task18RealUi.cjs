'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
function create({db,token,nonce}){
 const root=fs.realpathSync(path.resolve(__dirname,'../../frontend/dist'));
 const user={id:18001,username:'18001',full_name:'Synthetic Task18 Admin',role:'admin',worker_id:null,worker_code:null};
 let authenticated=false;
 const json=(res,status,value)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(value));
 const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon','.woff2':'font/woff2','.json':'application/json','.jpg':'image/jpeg','.webp':'image/webp'};
 function staticFile(req,res){
  if(req.method!=='GET')return json(res,405,{success:false});
  const u=new URL(req.url,'http://127.0.0.1'),rel=u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1));
  const file=path.resolve(root,rel);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()||fs.realpathSync(file)!==file||!mime[path.extname(file)])return json(res,404,{success:false});
  const body=fs.readFileSync(file);
  const hashes=path.extname(file)==='.html'?[...body.toString('utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m=>! /\bsrc\s*=/i.test(m[1])).map(m=>"'sha256-"+crypto.createHash('sha256').update(m[2].replace(/\r\n?/g,'\n')).digest('base64')+"'"):[];
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'"+(hashes.length?' '+hashes.join(' '):'')+"; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.writeHead(200,{'Content-Type':mime[path.extname(file)]});res.end(body);
 }
 async function handle(req,res){
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname==='/api/auth/login'&&req.method==='POST'){
   let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>4096){json(res,413,{});return true;}chunks.push(c);}
   const v=JSON.parse(Buffer.concat(chunks));if(v.username!=='18001'||v.password!=='task18-synthetic-only'||v.access_type!=='management'){json(res,401,{success:false,message:'Synthetic invalid login'});return true;}
   authenticated=true;json(res,200,{success:true,accessToken:token,user,message:'Synthetic login'});return true;
  }
  if(!authenticated||req.headers.authorization!=='Bearer '+token){json(res,401,{success:false});return true;}
  if(req.method==='GET'&&u.pathname==='/api/production/'){
   const row=db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get();
   const inRange=(!u.searchParams.get('date_from')||u.searchParams.get('date_from')<='2026-12-14')&&(!u.searchParams.get('date_to')||u.searchParams.get('date_to')>='2026-12-14');
   const data=inRange?[{id:18001,worker_id:2,worker_code:'OF2',full_name:'Synthetic OF MAI',process_id:2,process_code:'MAI',process_name:'Mài',work_date:'2026-12-14',shift:'A',status:'approved',machine_no:'OF-M',product_code:'OF-P',actual_output:row.output,tt_ok:row.output,tt_ng:0,total_time:2,actual_time:2,standard_output:100,updated_at:row.updated_at,note:row.note}]:[];
   json(res,200,{success:true,data,pagination:{page:1,page_size:20,total:data.length,total_pages:1},processes:[{id:2,name:'Mài',code:'MAI'}]});return true;
  }
  if(req.method==='GET'&&u.pathname==='/api/permissions/me'){json(res,200,{data:{permissions:['REPORT_APPROVED_VIEW','REPORT_EXPORT','EXCEL_DB_SYNC','DASHBOARD_VIEW']}});return true;}
  if(req.method==='GET'&&u.pathname==='/api/auth/me'){json(res,200,{success:true,data:user,user});return true;}
  return false;
 }
 return {staticFile,handle};
}
module.exports={create};
