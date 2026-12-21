import api from "./api";
import { buildBrowserV6Workbook } from "../workers/browserV6Client.js";

const base = "/reports/export-excel/browser-v6";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const templateByCode: Record<string,string> = {
 GC:"Workbook1.xlsx", MAI:"Workbook1.xlsx", DO:"Workbook1.xlsx", CAN:"Workbook1.xlsx", EP:"Workbook1.xlsx", XLBV:"Workbook1.xlsx",
 K1:"03_MAU_KIEM_1.xlsx", K2:"04_MAU_KIEM_2.xlsx",
 SX3:"Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx", CVK:"Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx"
};
export async function browserV6Enabled(signal?: AbortSignal): Promise<boolean> {
 const response=await api.get(base+"/status",{signal});
 return response.data?.enabled===true;
}
export async function downloadBrowserV6(yearMonth:string,processId:number,signal?:AbortSignal) {
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth)||!Number.isSafeInteger(processId)||processId<=0) throw new Error("Hãy chọn tháng và công đoạn hợp lệ.");
 const response=await api.post(base+"/data",{yearMonth,processId},{signal,timeout:180000});
 const payload=response.data?.data;
 const code=payload?.selectedProcessCodes?.[0];
 if(payload?.yearMonth!==yearMonth||payload?.dataSource!=="tidb.production_reports.approved"||payload?.partialProcessData!==true||payload.selectedProcessCodes?.length!==1||Object.keys(payload.processes||{}).length!==1||Number(payload.processes?.[code]?.processId)!==processId||!Object.hasOwn(templateByCode,code)) throw new Error("Dữ liệu xuất không đúng phạm vi công đoạn.");
 const name=templateByCode[code];
 const template=await api.post(base+"/template",{processId,name},{responseType:"arraybuffer",signal,timeout:60000});
 if(!(template.data instanceof ArrayBuffer)||template.data.byteLength<4) throw new Error("Không nhận được mẫu Excel.");
 const result=await buildBrowserV6Workbook(payload,{[name]:template.data},signal);
 if(signal?.aborted) throw new Error("Đã hủy xuất Excel.");
 if(!(result.bytes instanceof ArrayBuffer)||!result.bytes.byteLength||typeof result.fileName!=="string"||!result.fileName.endsWith(".xlsx")||/[\\/]/.test(result.fileName)) throw new Error("File Excel không hợp lệ.");
 const url=URL.createObjectURL(new Blob([result.bytes],{type:mime}));
 const a=document.createElement("a");
 try {a.href=url;a.download=result.fileName;document.body.appendChild(a);a.click();}
 finally {a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return result.fileName;
}
