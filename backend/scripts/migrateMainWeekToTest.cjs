'use strict';
// KTC MAIN -> TEST seven-day subset copier. Dry-run by default; never writes MAIN.
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const TABLES = [
  'processes','machines','product_standards','product_machine_standards',
  'defect_types','deduction_types','product_standard_versions',
  'users','workers','worker_processes','manager_processes',
  'machine_production_events','machine_production_event_defects',
  'production_reports','production_report_machine_lines','production_report_defects',
  'production_report_deductions','production_report_machine_defects',
  'production_report_snapshots'
];
const MASTERS = TABLES.slice(0,7);
const COMPOSITE = {worker_processes:['worker_id','process_id'],manager_processes:['manager_id','process_id']};
const quote = s => { assert.match(s,/^[a-z_]+$/); return '\x60'+s+'\x60'; };
const unique = arr => [...new Set(arr.filter(x => x !== null && x !== undefined && x !== ''))];
const ids = (rows, field) => unique(rows.map(r=>r[field]));
const key = (table,row) => JSON.stringify((COMPOSITE[table]||['id']).map(f=>String(row[f])));
const valuesEqual = (a,b) => JSON.stringify(a)===JSON.stringify(b) || String(a??'')===String(b??'');
function parameters(argv=process.argv.slice(2), env=process.env) {
  const get = name => argv.find(s=>s.startsWith('--'+name+'='))?.split('=').slice(1).join('=');
  const from=get('from'),to=get('to'),apply=argv.includes('--apply');
  for(const d of [from,to]) {
    assert.match(d||'',/^\d{4}-\d{2}-\d{2}$/,'date must be YYYY-MM-DD');
    assert.equal(new Date(d+'T00:00:00Z').toISOString().slice(0,10),d,'invalid date');
  }
  const days=(Date.parse(to+'T00:00:00Z')-Date.parse(from+'T00:00:00Z'))/86400000;
  assert.ok(Number.isInteger(days)&&days>=0&&days<=6,'at most seven days');
  if(apply) assert.equal(env.KTC_MIGRATE_APPROVE,'MAIN_READONLY_TO_TEST_ONLY','explicit TEST approval required');
  const source=env.KTC_MIGRATE_SOURCE_URL,target=env.KTC_MIGRATE_TARGET_URL;
  assert.ok(source&&target,'database URLs required in protected environment');
  for(const [raw,name] of [[source,'worker_management'],[target,'worker_management_test']]){
    const u=new URL(raw);
    assert.ok(['mysql:','mysqls:'].includes(u.protocol),'MySQL URL required');
    assert.equal(decodeURIComponent(u.pathname.slice(1)),name,'wrong database target');
    assert.ok(u.hostname&&u.username&&u.password,'database credentials missing');
  }
  assert.notEqual(source,target);
  return {from,to,apply,source,target};
}
async function metadata(db) {
  const [rows]=await db.query('SELECT TABLE_NAME,COLUMN_NAME,IS_NULLABLE,COLUMN_DEFAULT,EXTRA FROM information_schema.columns WHERE table_schema=DATABASE() ORDER BY ORDINAL_POSITION');
  const out=new Map();
  for(const r of rows){if(!out.has(r.TABLE_NAME))out.set(r.TABLE_NAME,new Map());out.get(r.TABLE_NAME).set(r.COLUMN_NAME,r);}
  return out;
}
async function fetch(db,t,filter='',args=[]) {
  const [rows]=await db.query('SELECT * FROM '+quote(t)+(filter?' WHERE '+filter:''),args);
  return rows;
}
async function fetchIds(db,meta,t,col,items) {
  if(!meta.has(t)||!meta.get(t).has(col)||!items.length)return [];
  const result=[];
  for(let i=0;i<items.length;i+=250) {
    const batch=items.slice(i,i+250);
    result.push(...await fetch(db,t,quote(col)+' IN ('+batch.map(()=>'?').join(',')+')',batch));
  }
  return result;
}
function comparable(table,a,b,cols) {
  const except=table==='users'?new Set(['password','status','created_at','updated_at']):new Set();
  return cols.filter(c=>!except.has(c)).every(c=>valuesEqual(a[c],b[c]));
}
async function migrate(o) {
  const mysql=require('mysql2/promise');
  const connect=uri=>mysql.createConnection({uri,ssl:{minVersion:'TLSv1.2'},dateStrings:true,decimalNumbers:false});
  const src=await connect(o.source);let dst;
  try {
    dst=await connect(o.target);
    const sm=await metadata(src),tm=await metadata(dst);
    for(const t of TABLES) {
      assert.equal(sm.has(t),tm.has(t),'table mismatch '+t);
      if(!sm.has(t))throw new Error('Missing required migration table '+t);
      const sc=[...sm.get(t).keys()],tc=[...tm.get(t).keys()];
      const missing=sc.filter(c=>!tc.includes(c));
      if(missing.length)throw Error('TEST schema lacks '+t+'.'+missing.join(','));
      const required=tc.filter(c=>{const x=tm.get(t).get(c);return x.IS_NULLABLE==='NO'&&x.COLUMN_DEFAULT===null&&!String(x.EXTRA).includes('auto_increment')});
      if(required.some(c=>!sc.includes(c)))throw Error('TEST has new required fields: '+t);
      if((COMPOSITE[t]||['id']).some(c=>!sc.includes(c)))throw Error('No stable key for '+t);
    }
    const data=new Map(),set=(t,rows)=>data.set(t,rows),get=t=>data.get(t)||[];
    // Always include all master IDs to preserve foreign-key and snapshot identity.
    for(const t of MASTERS)set(t,await fetch(src,t));
    set('workers',await fetch(src,'workers'));
    set('worker_processes',await fetch(src,'worker_processes'));
    set('manager_processes',await fetch(src,'manager_processes'));
    const reports=await fetch(src,'production_reports','work_date BETWEEN ? AND ?',[o.from,o.to]);
    set('production_reports',reports);
    const reportIds=ids(reports,'id');
    const lines=await fetchIds(src,sm,'production_report_machine_lines','report_id',reportIds);
    set('production_report_machine_lines',lines);
    for(const t of ['production_report_defects','production_report_deductions','production_report_snapshots'])
      set(t,await fetchIds(src,sm,t,'report_id',reportIds));
    set('production_report_machine_defects',await fetchIds(src,sm,'production_report_machine_defects','machine_line_id',ids(lines,'id')));
    const weekEvents=await fetch(src,'machine_production_events','work_date BETWEEN ? AND ?',[o.from,o.to]);
    const linked=await fetchIds(src,sm,'machine_production_events','id',ids(lines,'machine_event_id'));
    const events=[...new Map([...weekEvents,...linked].map(x=>[key('machine_production_events',x),x])).values()];
    set('machine_production_events',events);
    set('machine_production_event_defects',await fetchIds(src,sm,'machine_production_event_defects','machine_event_id',ids(events,'id')));
    const userIds=unique([...ids(get('workers'),'user_id'),...ids(get('manager_processes'),'manager_id'),...ids(reports,'reviewed_by'),...ids(reports,'updated_by'),...ids(events,'created_by'),...ids(events,'updated_by')]);
    const userRefs=await fetchIds(src,sm,'users','id',userIds);
    const managers=await fetch(src,'users',"LOWER(role) IN ('manager','lead')");
    set('users',[...new Map([...userRefs,...managers].map(x=>[key('users',x),x])).values()]);
    for(const [parent,col,child,ref] of [
      ['workers','user_id','users','id'],['production_reports','worker_id','workers','id'],
      ['production_reports','process_id','processes','id'],
      ['production_report_machine_lines','report_id','production_reports','id'],
      ['machine_production_event_defects','machine_event_id','machine_production_events','id'],
      ['production_report_machine_defects','machine_line_id','production_report_machine_lines','id'],
    ]) {
      const known=new Set(ids(get(child),ref).map(String));
      for(const r of get(parent))if(r[col]!=null&&!known.has(String(r[col])))throw Error('Unresolved '+parent+'.'+col);
    }
    // Fail closed if any imported row would replace unrelated TEST identity.
    const plans=[];
    for(const t of TABLES) {
      const columns=[...sm.get(t).keys()];
      const existing=await fetch(dst,t);
      const targetByKey=new Map(existing.map(r=>[key(t,r),r]));
      let inserted=0,matched=0;
      for(const row of get(t)){
        const other=targetByKey.get(key(t,row));
        if(!other){inserted++;continue;}
        if(!comparable(t,row,other,columns))throw Error('TEST primary-key conflict in '+t+' at '+key(t,row));
        matched++;
      }
      plans.push({table:t,source_rows:get(t).length,to_insert:inserted,already_present:matched});
    }
    console.log(JSON.stringify({mode:o.apply?'APPLY':'DRY_RUN',from:o.from,to:o.to,source:'MAIN SELECT only',target:'TEST',plan:plans},null,2));
    if(!o.apply)return;
    assert.equal(process.env.KTC_MIGRATE_BACKUP_VERIFIED,'YES','verified TEST backup is mandatory');
    await dst.beginTransaction();
    try {
      for(const p of plans) {
        if(!p.to_insert)continue;
        const t=p.table,cols=[...sm.get(t).keys()],keys=COMPOSITE[t]||['id'];
        const existing=await fetch(dst,t);
        const known=new Set(existing.map(r=>key(t,r)));
        for(const row of get(t)){
          if(known.has(key(t,row)))continue;
          const copy={...row};
          if(t==='users'){
            copy.password='!TEST_DISABLED_'+crypto.randomBytes(24).toString('hex');
            copy.status='inactive';
          }
          await dst.execute('INSERT INTO '+quote(t)+' ('+cols.map(quote).join(',')+') VALUES ('+cols.map(()=>'?').join(',')+')',cols.map(c=>copy[c]));
        }
      }
      await dst.commit();
      console.log('COMMITTED TEST ONLY; imported accounts disabled pending TEST password setup');
    }catch(err){await dst.rollback();throw err;}
  }finally{if(dst)await dst.end();await src.end();}
}
if(require.main===module) {
  try{const o=parameters();migrate(o).catch(err=>{console.error('MIGRATION_ABORTED:',err.message);process.exitCode=1});}
  catch(err){console.error('MIGRATION_ABORTED:',err.message);process.exitCode=1;}
}
module.exports={parameters,TABLES};
