'use strict';
// Narrow synthetic API contract for Task18.2. Never imports a production DB driver.
const CODES=['GC','MAI','DO','K1','K2','CAN','EP','XLBV','SX3','CVK'];
const DATE='2026-12-14', INITIAL='2026-12-14T02:00:00.000Z';
function createBusiness(db,nonce,{existing=false}={}){
 const token='task18-'+nonce;let expired=false;
 if(!existing){db.exec("ALTER TABLE synthetic_reports ADD COLUMN updated_at TEXT; ALTER TABLE synthetic_reports ADD COLUMN note TEXT; ALTER TABLE synthetic_reports ADD COLUMN revision INTEGER NOT NULL DEFAULT 0; CREATE TABLE synthetic_mutations (seq INTEGER PRIMARY KEY, report_id INTEGER NOT NULL, old_output REAL, new_output REAL, old_version TEXT, new_version TEXT);");
 db.prepare('UPDATE synthetic_reports SET updated_at=?,note=? WHERE id=18001').run(INITIAL,'synthetic only');db.exec('PRAGMA user_version=1');}
 const current=()=>db.prepare('SELECT * FROM synthetic_reports WHERE id=18001').get();
 const json=(res,status,data)=>res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(data));
 function report(){
  const row=current();return {id:18001,worker_id:2,worker_code:'OF2',full_name:'Synthetic OF MAI',process_code:'MAI',process_id:2,work_date:DATE,created_at:DATE+'T01:00:00Z',updated_at:row.updated_at,shift:'A',status:'approved',dataSource:'production_reports',isApprovedDatabaseRecord:true,operation_mode:'MANUAL',operation_type:'CUT',machine_no:'OF-M',product_code:'OF-P',product_name:'OF-P',total_time:2,actual_time:2,deduction_time:0,standard_output:100,training_percent_snapshot:100,training_percent:100,actual_output:row.output,tt_ok:row.output,tt_ng:0,deductions:[],defects:[],note:row.note};
 }
 async function handle(req,res){
  const u=new URL(req.url,'http://127.0.0.1');
  if(!['/api/reports/export-excel/company-data','/api/production/excel-sync'].includes(u.pathname))return json(res,404,{success:false});
  if(expired||req.headers.authorization!=='Bearer '+token)return json(res,401,{success:false,code:'TOKEN_EXPIRED'});
  if(req.method==='GET'&&u.pathname==='/api/reports/export-excel/company-data'){
   const date=u.searchParams.get('date'),selected=u.searchParams.get('process_codes');
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return json(res,400,{success:false});
   const codes=selected?selected.split(','):CODES;
   if(new Set(codes).size!==codes.length||codes.some(c=>!CODES.includes(c)))return json(res,400,{success:false});
   const processes=Object.fromEntries(codes.map(c=>[c,{processCode:c,reports:c==='MAI'&&date.slice(0,7)==='2026-12'?[report()]:[],deductionTypes:[],defectTypes:[]}]));
   return json(res,200,{success:true,data:{yearMonth:date.slice(0,7),dataSource:'tidb.production_reports.approved',partialProcessData:!!selected,selectedProcessCodes:codes,processes}});
  }
  if(req.method!=='POST'||u.pathname!=='/api/production/excel-sync')return json(res,405,{success:false});
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>1048576)return json(res,413,{success:false});chunks.push(chunk);}
  let changes;try{changes=JSON.parse(Buffer.concat(chunks)).changes;}catch{return json(res,400,{success:false});}
  if(!Array.isArray(changes)||!changes.length||changes.length>100)return json(res,400,{success:false});
  const results=[];
  db.exec('BEGIN IMMEDIATE');
  try{
   for(const change of changes){
    const row=current(),patch=change?.patch;
    if(change?.id!==18001||change.create||!patch||!Object.keys(patch).length||Object.keys(patch).some(k=>!['tt_ok','note'].includes(k))||('tt_ok'in patch&&(!Number.isInteger(patch.tt_ok)||patch.tt_ok<0))||('note'in patch&&typeof patch.note!=='string')){
      results.push({id:change?.id??null,success:false,code:'INVALID_SYNTHETIC_PATCH'});continue;
    }
    if(change.expected_updated_at!==row.updated_at){results.push({id:18001,success:false,code:'STALE_VERSION',updated_at:row.updated_at});continue;}
    const output=patch.tt_ok??row.output,note=patch.note??row.note;
    const version=new Date(Date.parse(INITIAL)+(row.revision+1)*1000).toISOString();
    db.prepare('UPDATE synthetic_reports SET output=?,note=?,updated_at=?,revision=revision+1 WHERE id=18001').run(output,note,version);
    db.prepare('INSERT INTO synthetic_mutations(report_id,old_output,new_output,old_version,new_version) VALUES (?,?,?,?,?)').run(18001,row.output,output,row.updated_at,version);
    results.push({id:18001,success:true,updated_at:version,version:row.revision+1});
   }
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e;}
  const succeeded=results.filter(r=>r.success).length,failed=results.length-succeeded;
  return json(res,failed?207:200,{succeeded,failed,results});
 }
 return {handle,token,expire:()=>{expired=true;}};
}
module.exports={createBusiness};
