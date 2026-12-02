const ProductionTemp = require("../models/productionTempModel");

const hasDefectPayload=(line)=>{
  const direct=Array.isArray(line?.defects)?line.defects:[];
  if(direct.some(item=>Number(item?.quantity??item?.qty??item?.ng_quantity)>0))return true;
  let raw=line?.defects_json;
  if(typeof raw==="string"){
    try{raw=JSON.parse(raw||"[]");}catch{return false;}
  }
  if(Array.isArray(raw))return raw.some(item=>Number(item?.quantity??item?.qty??item?.ng_quantity)>0);
  if(raw&&typeof raw==="object"){
    if(Array.isArray(raw.defects))return raw.defects.some(item=>Number(item?.quantity??item?.qty??item?.ng_quantity)>0);
    return Object.entries(raw).some(([key,value])=>{
      if(["selectedDefects","selectedNg","total","ngQuantity"].includes(key))return false;
      return Number(typeof value==="object"&&value?(value.quantity??value.qty??value.ng_quantity):value)>0;
    });
  }
  return false;
};

async function fillApprovedReportSourceFallback(data) {
    const sourceTempId=Number(data.source_temp_id||0);
    const currentDefects=Array.isArray(data.defects)?data.defects:[];
    const onlyUnclassified=currentDefects.length===1&&String(currentDefects[0]?.defect_code||"").trim().toUpperCase()==="NG_UNCLASSIFIED";
    const needsWorkerDefectFallback=Number(data.tt_ng||0)>0&&(currentDefects.length===0||onlyUnclassified);
    const approvedMachineLines=Array.isArray(data.machine_lines)?data.machine_lines:[];



    const needsMachineDefectFallback=approvedMachineLines.some(line=>!hasDefectPayload(line));
    if(sourceTempId>0&&(needsWorkerDefectFallback||needsMachineDefectFallback||approvedMachineLines.length===0)){
      const temp=await ProductionTemp.getDetail(sourceTempId);
      if(temp){
        if(needsWorkerDefectFallback&&Array.isArray(temp.defects)&&temp.defects.length)data.defects=temp.defects;
        const tempLines=Array.isArray(temp.machine_lines)?temp.machine_lines:[];
        if(tempLines.length){
          if(approvedMachineLines.length){
            data.machine_lines=approvedMachineLines.map((line,index)=>{
              if(hasDefectPayload(line))return line;
              const sameKey=tempLines.find(candidate=>String(candidate?.machine_code||"").trim().toUpperCase()===String(line?.machine_code||"").trim().toUpperCase()&&String(candidate?.product_code||"").trim().toUpperCase()===String(line?.product_code||"").trim().toUpperCase());
              const sourceLine=sameKey||tempLines[index];
              if(!sourceLine)return line;
              const sourceDefects=Array.isArray(sourceLine.defects)?sourceLine.defects:[];
              if(!sourceDefects.length)return line;
              return {...line,defects:sourceDefects,defects_json:JSON.stringify(sourceDefects)};
            });
          }else{
            data.machine_lines=tempLines.map(line=>({...line,defects_json:line.defects_json||JSON.stringify(line.defects||[])}));
          }
        }
      }
    }
}

module.exports = { fillApprovedReportSourceFallback };
