'use strict';

// Read-only MCP transport. Disabled until an OAuth resource-server adapter is configured.
// No arbitrary SQL, no credentials, no mutations.
const express = require('express');
const db = require('../config/db');
const auth = require('../middleware/authMiddleware');
const permission = require('../middleware/permissionMiddleware');
const { expensiveUserLimiter } = require('../middleware/rateLimiters');
const router = express.Router();
const versions = ['2025-11-25','2025-06-18','2025-03-26'];
const tools = [
  { name:'list_pending_reports', description:'Read pending MAI/DO reports for one work date, with pagination.', inputSchema:{type:'object',properties:{date:{type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$'},process:{type:'string',enum:['MAI','DO']},after_id:{type:'integer',minimum:0}},required:['date','process'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
  { name:'summarize_pending_reports', description:'Count pending MAI/DO reports and sum output by shift for one work date.',inputSchema:{type:'object',properties:{date:{type:'string',pattern:'^\\d{4}-\\d{2}-\\d{2}$'},process:{type:'string',enum:['MAI','DO']}},required:['date','process'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
];
function validDate(s) {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;
}
async function runTool(name,args,query){
  const a=args||{};
  if(!a||typeof a!=='object'||Array.isArray(a)||!validDate(a.date)||!['MAI','DO'].includes(a.process)) throw new Error('Invalid date or process');
  const allowed=name==='list_pending_reports'?['date','process','after_id']:['date','process'];
  if(Object.keys(a).some(k=>!allowed.includes(k)))throw new Error('Unexpected argument');
  const params=[a.date,a.process];
  if(name==='summarize_pending_reports'){
    const [rows]=await query("SELECT r.shift, COUNT(*) AS reports, SUM(r.actual_output) AS output, SUM(r.tt_ok) AS ok_qty, SUM(r.tt_ng) AS ng_qty FROM production_reports_temp r JOIN processes p ON p.id=r.process_id WHERE r.work_date=? AND p.process_code=? AND r.status='pending' GROUP BY r.shift ORDER BY r.shift",params);
    return {rows};
  }
  if(name==='list_pending_reports'){
    const after=a.after_id??0;
    if(!Number.isSafeInteger(after)||after<0)throw new Error('Invalid after_id');
    const [rows]=await query("SELECT r.id,r.work_date,p.process_code,w.worker_code,r.shift,r.machine_no,r.product_name,r.total_time,r.actual_time,r.deduction_time,r.standard_output,r.actual_output,r.tt_ok,r.tt_ng,r.status FROM production_reports_temp r JOIN processes p ON p.id=r.process_id JOIN workers w ON w.id=r.worker_id WHERE r.work_date=? AND p.process_code=? AND r.status='pending' AND r.id>? ORDER BY r.id LIMIT 101",[...params,after]);
    const next = rows.length>100 ? Number(rows[99].id) : null;
    if(next!==null && (!Number.isSafeInteger(next)||next<=after))throw new Error('Unsafe pagination cursor');
    return {rows:rows.slice(0,100),next_after_id:next};
  }
  throw new Error('Unknown tool');
}
router.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  // Deliberately fail closed. The existing JWT is only for internal contract testing.
  if(process.env.KTC_MCP_INTERNAL_TEST_ENABLED!=='true')return res.status(404).end();
  if(req.headers.origin)return res.status(403).end();
  next();
});
router.use(auth,(req,res,next)=>req.user?.is_super_admin===true?next():res.status(403).end(),permission('REPORT_PENDING_VIEW'),expensiveUserLimiter);
router.get('/',(_req,res)=>res.status(405).end());
router.post('/',async(req,res)=>{
  const m=req.body;
  const send=(result)=>res.json({jsonrpc:'2.0',id:m.id,result});
  const fail=(code,message)=>res.json({jsonrpc:'2.0',id:m?.id??null,error:{code,message}});
  if(!m||Array.isArray(m)||m.jsonrpc!=='2.0'||typeof m.method!=='string')return fail(-32600,'Invalid request');
  if(m.id===undefined)return res.status(202).end();
  if(m.method==='initialize')return send({protocolVersion:versions.includes(m.params?.protocolVersion)?m.params.protocolVersion:versions[0],capabilities:{tools:{}},serverInfo:{name:'ktc-readonly',version:'0.1.0'}});
  if(m.method==='ping')return send({});
  if(m.method==='tools/list')return send({tools});
  if(m.method!=='tools/call')return fail(-32601,'Method not found');
  if(!tools.some(t=>t.name===m.params?.name))return fail(-32602,'Unknown tool');
  try{
    const executor=db.promise();
    const data=await runTool(m.params.name,m.params.arguments,executor.query.bind(executor));
    return send({content:[{type:'text',text:JSON.stringify(data)}]});
  }catch(_error){return send({isError:true,content:[{type:'text',text:'Query failed or invalid arguments'}]});}
});
module.exports=router;
module.exports.runTool=runTool;
module.exports.toolDefinitions=tools;
