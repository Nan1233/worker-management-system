'use strict';
const {VERSION,DEFAULT_MAX_REPORT_HOURS,validate}=require('../../shared/xlbvMappingCandidate.cjs');
const KEY='xlbv_mapping_v1';
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o||{},k);
const parse=v=>typeof v==='string'?JSON.parse(v):v||{};
const number=v=>v===null||v===undefined||typeof v==='boolean'||String(v).trim()===''?null:Number(v);
const isXlbv=r=>[6,60004].includes(Number(r?.process_id))||String(r?.process_code||'').trim().toUpperCase()==='XLBV';
const fail=()=>{throw Object.assign(new Error('Metadata XLBV không hợp lệ'),{status:422,code:'INVALID_XLBV_MAPPING',isPublic:true});};
function configuredLimit(env=process.env){
 const n=env.KTC_XLBV_MAX_REPORT_HOURS===undefined?DEFAULT_MAX_REPORT_HOURS:number(env.KTC_XLBV_MAX_REPORT_HOURS);
 if(!Number.isFinite(n)||n<=0)fail();return n;
}
function prepareNew(report){
 if(isXlbv(report)&&!own(parse(report.extra_data),KEY))fail();
 return prepare(report);
}
function validateStored(report){
 if(!isXlbv(report))return;
 const extra=parse(report.extra_data);if(!own(extra,KEY))return;
 const m=extra[KEY];if(!m||!Number.isFinite(m.maxReportHours)||m.maxReportHours<=0)fail();
 if(!validate(m,{maxReportHours:m.maxReportHours}))fail();
 if(m.workerHours!==number(report.actual_time)||m.trainingFactor!==number(report.training_percent_snapshot)/100||m.output!==number(report.actual_output)||m.ok!==number(report.tt_ok)||m.ng!==number(report.tt_ng)||m.hourlyRate!==number(report.standard_output))fail();
}
function prepare(report,previous=null,incoming=report.extra_data,env=process.env){
 if(!isXlbv(report))return;
 const old=parse(previous?.extra_data),next=parse(incoming);
 const had=own(old,KEY),has=own(next,KEY);
 if(!had&&!has)return;
 if(had)validateStored(previous);
 if(has&&(!next[KEY]||next[KEY].version!==VERSION))fail();
 const request=has?next[KEY]:old[KEY];
 const maxReportHours=had?old[KEY].maxReportHours:configuredLimit(env);
 const factor=number(report.training_percent_snapshot);
 if(factor===null)fail();
 const m={version:VERSION,classification:request.classification,workerHours:number(report.actual_time),eligibleHours:number(request.eligibleHours),trainingFactor:factor/100,hourlyRate:number(report.standard_output),output:number(report.actual_output),ok:number(report.tt_ok),ng:number(report.tt_ng),description:request.description??null,maxReportHours};
 if(!validate(m,{maxReportHours}))fail();
 return {...old,...next,[KEY]:m};
}
module.exports={KEY,prepare,prepareNew,validateStored,configuredLimit};
