'use strict';

// Explicit versioned data contract. Absence is legacy, never infer F from E.
const FIELD='k2_shortage_hours';
const parseExtra=value=>{
 if(value===undefined||value===null)return {};
 if(typeof value==='string'){try{value=JSON.parse(value);}catch{return null;}}
 return value&&typeof value==='object'&&!Array.isArray(value)?value:null;
};
function shortageHours(extra){
 const data=parseExtra(extra);
 if(data===null)return {present:false,valid:false,value:null};
 if(!Object.prototype.hasOwnProperty.call(data,FIELD))return {present:false,valid:true,value:null};
 const raw=data[FIELD];
 const valid=typeof raw==='number'&&Number.isFinite(raw)&&raw>=0&&raw<=12;
 return {present:true,valid,value:valid?raw:null};
}
const identity=value=>String(value??'').normalize('NFC').trim().replace(/\s+/g,' ').toUpperCase();
function isExcludedDefect(item){
 return ['TÁI ĐI CVN','KQD'].includes(identity(item?.defect_name??item?.defect_type_name));
}
// Call only with authoritative process-scoped catalogue names, never client aliases.
function countedNg(defects){
 return defects.reduce((sum,item)=>sum+(isExcludedDefect(item)?0:Number(item.quantity||0)),0);
}
function validateK2Hours(report){
 const f=shortageHours(report.extra_data);
 if(!f.valid)return {legacy:false,valid:false};
 if(!f.present)return {legacy:true,valid:true};
 const numeric=x=>typeof x==='number'||(typeof x==='string'&&x.trim()!=='')?Number(x):NaN;
 const v=numeric(report.total_time),w=numeric(report.actual_time),e=numeric(report.deduction_time);
 return {legacy:false,valid:f.valid&&[v,w,e].every(n=>Number.isFinite(n)&&n>=0&&n<=12)&&f.value<=v&&Math.abs(v-f.value-w)<=.02};
}
module.exports={FIELD,shortageHours,isExcludedDefect,countedNg,validateK2Hours};
