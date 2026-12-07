'use strict';
const {createHash}=require('node:crypto');
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
async function fetchCompleteCompanyData({date,codes,fetchData}){
 const selected=[...new Set(codes)];
 if(!selected.length||selected.length!==codes.length)throw Error('Invalid company process list');
 try{return await fetchData(date,null,false);}catch(e){if(e?.apiCode!=='EXCEL_MONTH_LIMIT')throw e;}
 // Only fallback on the explicit aggregate budget error. Never bypass authorization,
 // and never use a partial result as a full workbook export.
 const parts=new Map(),hashes=new Map();
 let template=null;
 for(const code of selected){
 const data=await fetchData(date,[code],true);
 validatePart(data,code,date);
 if(template&&fingerprint(template.formulaSettings)!==fingerprint(data.formulaSettings))throw Error('Cấu hình công thức đã thay đổi trong lúc tải Excel. Hãy thử lại.');
 template ||= data;
 parts.set(code,data.processes[code]);
 hashes.set(code,fingerprint(data));
 }
 // Re-read all parts without cache before any workbook is written. This is
 // optimistic change detection, NOT a database transaction snapshot.
 for(const code of selected){
 const data=await fetchData(date,[code],true);
 validatePart(data,code,date);
 if(hashes.get(code)!==fingerprint(data))throw Object.assign(Error('Dữ liệu Excel thay đổi trong lúc tải. Chưa ghi file, hãy thử lại.'),{code:'COMPANY_DATA_CHANGED'});
 }
 return {...template,processes:Object.fromEntries(parts),diagnostics:Object.fromEntries([...parts].map(([code,p])=>[code,{reports:p.reports.length,deductionTypes:p.deductionTypes?.length||0,defectTypes:p.defectTypes?.length||0,physicalMachineEvents:p.physicalMachineEvents?.length||0}])),selectedProcessCodes:selected,partialProcessData:false,expectedFileCount:selected.length+1,segmentedExport:true};
}
function validatePart(data,code,date){
 if(data?.yearMonth!==date.slice(0,7)||data.partialProcessData!==true||data.selectedProcessCodes?.length!==1||data.selectedProcessCodes[0]!==code||Object.keys(data.processes||{}).join(',')!==code||!Array.isArray(data.processes[code].reports)||data.diagnostics?.[code]?.reports!==data.processes[code].reports.length)throw Error('Dữ liệu từng công đoạn không đầy đủ hoặc sai kỳ.');
}
module.exports={fetchCompleteCompanyData};
