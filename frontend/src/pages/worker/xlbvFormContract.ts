import type { XlbvClassification, XlbvMappingInput } from "../../types/production";
type Fields={xlbvClassification?:string;xlbvEligibleHours?:string;xlbvDescription?:string};
const isClassification=(v:unknown):v is XlbvClassification=>v==="DIRECT"||v==="INDIRECT"||v==="OUTSIDE";
export const isXlbv=(code:unknown,id?:unknown)=>String(code??"").trim().toUpperCase()==="XLBV"||[6,60004].includes(Number(id));
export function validateXlbv(form:Fields,actualHours:number,allowLegacy=false):string{
 const c=form.xlbvClassification??"";
 if(!c&&allowLegacy)return "";
 if(!isClassification(c))return "Vui lòng chọn phân loại công việc XLBV.";
 const raw=form.xlbvEligibleHours??"";
 const l=Number(raw);
 if(!raw.trim()||!Number.isFinite(l)||l<0||l>actualHours)return "Giờ tính kế hoạch L phải từ 0 đến giờ công thực tế K.";
 if(c!=="DIRECT"&&(l!==0||!form.xlbvDescription?.trim()))return "Giờ L phải bằng 0 và cần nhập nội dung công việc gián tiếp/gia công ngoài.";
 return "";
}
export function xlbvPayload(form:Fields):{xlbv_mapping_v1?:XlbvMappingInput}{
 if(!isClassification(form.xlbvClassification))return {};
 return {xlbv_mapping_v1:{version:"xlbv-v1",classification:form.xlbvClassification,eligibleHours:Number(form.xlbvEligibleHours),description:form.xlbvDescription?.trim()||null}};
}
export function hydrateXlbv(raw:unknown):Required<Fields>{
 const empty={xlbvClassification:"",xlbvEligibleHours:"",xlbvDescription:""};
 if(!raw||typeof raw!=="object")return empty;
 const m=(raw as {xlbv_mapping_v1?:{version?:string;classification?:string;eligibleHours?:number;description?:string}}).xlbv_mapping_v1;
 if(m?.version!=="xlbv-v1")return empty;
 return {xlbvClassification:m.classification??"",xlbvEligibleHours:m.eligibleHours==null?"":String(m.eligibleHours),xlbvDescription:m.description??""};
}
