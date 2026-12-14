import { getAccessToken } from "../utils/authStorage";
import api from "./api";
import { clearSessionCache, getSessionCached } from "./sessionCache";
import type { ProductionDeduction, ProductionDefect, ProductionReport } from "../types/production";

type ProductionMachineLine = NonNullable<ProductionReport["machine_lines"]>[number];
export type ApprovedGcIntervalPatch = Partial<Omit<ProductionReport, "machine_lines">> & {
  machine_lines?: Array<ProductionMachineLine | { id: number; participation_start_at: string; participation_end_at: string }>;
};

export interface CompanyNetworkAccess { allowed:boolean; restricted:boolean; enforced:boolean; configured:boolean; client_ip:string; message:string; }
export const getCompanyNetworkAccess=async(forceRefresh=false):Promise<CompanyNetworkAccess>=>{const loader=async()=>{const res=await api.get("/network/access");return res.data?.data||res.data;};if(forceRefresh)return loader();return getSessionCached("network-access",5*60*1000,loader);};
export const createTempReport=async(data:ProductionReport)=>{const res=await api.post("/production-temp",data,{timeout:20000,_skipProactiveRefresh:true} as any);return res.data;};
export interface SimilarReportCheckResponse{success:boolean;duplicate:boolean;data:{id:number;status:string;work_date:string;shift:string;machine_no:string;product_name:string}|null;message:string;}
export const checkSimilarTempReport=async(data:Pick<ProductionReport,"process_id"|"work_date"|"shift"|"machine_no"|"product_name">&Partial<Pick<ProductionReport,"operation_mode"|"work_type"|"operation_type">>):Promise<SimilarReportCheckResponse>=>{const res=await api.post("/production-temp/check-similar",data);return res.data;};
export const getTempDates=async()=>{const res=await api.get("/production-temp/dates");return res.data.data||res.data||[];};
export const getTempReportsByDate=async(date:string):Promise<ProductionReport[]>=>{const res=await api.get(`/production-temp/by-date?date=${date}`);return res.data.data||res.data||[];};
export const getTempReportById=async(id:number):Promise<ProductionReport>=>{const res=await api.get(`/production-temp/${id}`,{params:{_t:Date.now()},headers:{"Cache-Control":"no-cache"}});return res.data.data||res.data;};
export const getTempReportDetail=async(id:number):Promise<ProductionReport>=>getTempReportById(id);
export const getMyTempReports=async()=>{const res=await api.get("/production-temp/my",{params:{_t:Date.now()},headers:{"Cache-Control":"no-cache","Pragma":"no-cache"}});return res.data.data||res.data||[];};
export interface DailyWorkingHours{work_date:string;counted_hours:number;limit_hours:number;}
export const getMyDailyWorkingHours=async(date:string):Promise<DailyWorkingHours>=>{const res=await api.get("/production-temp/daily-hours",{params:{date}});return res.data?.data||res.data;};
export interface ManagerReportPagination{page:number;page_size:number;total:number;total_pages:number;}
export interface ManagerReportPage{data:ProductionReport[];pagination:ManagerReportPagination;processes?:Array<{id:number;process_code?:string;process_name:string}>;previous_count?:number;}
export interface PendingReportFilters{dateFrom?:string;dateTo?:string;shift?:string;processId?:number|string;processName?:string;search?:string;page?:number;pageSize?:number;signal?:AbortSignal;includeMeta?:boolean;}
const normalizeManagerReportPage=(payload:any):ManagerReportPage=>({data:Array.isArray(payload?.data)?payload.data:Array.isArray(payload)?payload:[],pagination:{page:Number(payload?.pagination?.page||1),page_size:Number(payload?.pagination?.page_size||20),total:Number(payload?.pagination?.total ?? (Array.isArray(payload?.data)?payload.data.length:0)),total_pages:Math.max(1,Number(payload?.pagination?.total_pages||1))},processes:Array.isArray(payload?.processes)?payload.processes:undefined,previous_count:Number(payload?.previous_count||0)});
const managerReportParams=(filters:PendingReportFilters,approved=false)=>({
  date_from:filters.dateFrom||undefined,
  date_to:filters.dateTo||undefined,
  shift:approved?filters.shift||undefined:filters.shift,
  process_id:filters.processId||undefined,
  process_name:approved?filters.processName||undefined:filters.processName,
  search:approved?filters.search?.trim()||undefined:filters.search?.trim(),
  page:filters.page || 1,
  page_size:filters.pageSize || 20,
  include_meta:filters.includeMeta===false?0:1
});
export const getPendingReports=async(filters:PendingReportFilters={}):Promise<ManagerReportPage>=>{const res=await api.get("/production-temp/pending",{params:managerReportParams(filters),signal:filters.signal});return normalizeManagerReportPage(res.data);};
export interface ApprovedReportFilters extends PendingReportFilters{}
export const getApprovedReports=async(filters:ApprovedReportFilters={}):Promise<ManagerReportPage>=>{const key=["manager-approved-v3",filters.dateFrom||"",filters.dateTo||"",filters.shift||"",filters.processId||"",filters.processName||"",filters.search?.trim()||"",filters.page||1,filters.pageSize||20,filters.includeMeta===false?0:1].join(":");return getSessionCached(key,15000,async()=>{const res=await api.get("/production/",{params:managerReportParams(filters,true)});return normalizeManagerReportPage(res.data);});};
export const invalidatePendingReportCache=()=>clearSessionCache("manager-pending");
export const invalidateApprovedReportCache=()=>{clearSessionCache("manager-approved-v3");};
export const invalidateManagerReportCaches=()=>{clearSessionCache("manager-pending");clearSessionCache("manager-approved");clearSessionCache("manager-approved-v2");clearSessionCache("manager-approved-v3");};
export const getReports=async():Promise<ProductionReport[]> =>(await getApprovedReports()).data;
export const getReportById=async(id:number,source?:string|null)=>{const normalizedSource=String(source||"").toLowerCase();const url=normalizedSource==="pending"||normalizedSource==="temp"?`/production-temp/${id}`:`/production/${id}`;const res=await api.get(url,{params:{_t:Date.now()},headers:{"Cache-Control":"no-cache","Pragma":"no-cache"}});return res.data.data||res.data;};
export const updateReport=async(id:number,data:ProductionReport|ApprovedGcIntervalPatch,source:"pending"|"approved"="approved",expectedUpdatedAt:string|null=null)=>{const endpoint=source==="pending"?`/production-temp/${id}`:`/production/${id}`;const payload=source==="approved"?{...data,expected_updated_at:expectedUpdatedAt||undefined}:{...data,expected_updated_at:expectedUpdatedAt||data.updated_at||undefined};const res=await api.put(endpoint,payload);return res.data;};
export const updateTempReport=async(id:number,data:ProductionReport)=>updateReport(id,data,"pending");
export const deleteReport = async (id: number, reason: string) => {
  const res = await api.delete(`/production/${id}`, {
    data: { reason: String(reason || "").trim() },
  });
  return res.data;
};
export const createApprovedReportFromExcel=async(data:ProductionReport)=>{const res=await api.post("/production/excel-sync",{changes:[{create:true,data,source:{file:"Manager Web",sheet:"Quản lý báo cáo"}}]});const result=res.data?.results?.[0];if(!result?.success)throw new Error(result?.message||res.data?.message||"Không thể thêm báo cáo");return {...result,excel_sync:res.data?.excel_sync};};
const downloadExcelBlob=(blob:Blob,filename:string)=>{const url=window.URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=filename;document.body.appendChild(link);link.click();link.remove();window.URL.revokeObjectURL(url);};
const downloadExcel=(data:BlobPart,filename:string)=>downloadExcelBlob(new Blob([data],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}),filename);
const exportReportExcel=async(date:string,type:"pending"|"approved",filename:string)=>{const res=await api.get(`/reports/export-excel?date=${date}&type=${type}`,{responseType:"blob"});downloadExcel(res.data,filename);};
export const exportProductionExcel=async(date:string)=>exportReportExcel(date,"pending",`BaoCaoChoDuyet_${date}.xlsx`);
export const getApprovedDates=async()=>{const res=await api.get("/production/dates");return res.data.data||res.data||[];};
export const getApprovedReportsByDate=async(date:string):Promise<ProductionReport[]> =>(await getApprovedReports({dateFrom:date,dateTo:date})).data;
export const exportApprovedExcel=async(date:string)=>exportReportExcel(date,"approved",`BaoCaoDaDuyet_${date}.xlsx`);
export type TempReviewTarget={id:number;expected_updated_at?:string|null};
const normalizeTempReviewTargets=(items:Array<number|TempReviewTarget>)=>{
  if(!Array.isArray(items)||items.length===0)throw new Error("Vui lòng chọn ít nhất một báo cáo hợp lệ.");
  const targets=items.map((item)=>{
    const rawId=typeof item==="number"?item:item?.id;
    const id=typeof rawId==="number"?rawId:Number(rawId);
    if(!Number.isSafeInteger(id)||id<=0)throw new Error("ID báo cáo không hợp lệ. Vui lòng tải lại danh sách rồi thử lại.");
    return {id,expected_updated_at:typeof item==="number"?undefined:item.expected_updated_at??null};
  });
  const uniqueIds=new Set(targets.map(item=>item.id));
  if(uniqueIds.size!==targets.length)throw new Error("Danh sách có báo cáo bị trùng. Vui lòng tải lại danh sách.");
  if(targets.length>100)throw new Error("Chỉ có thể duyệt tối đa 100 báo cáo mỗi lần.");
  return targets;
};
const postTempReview=async(endpoint:string,payload:{ids:number[];targets?:TempReviewTarget[];reason?:string},invalidatePending=false)=>{
  const res=await api.post(endpoint,payload);
  invalidateManagerReportCaches();
  if(invalidatePending)invalidatePendingReportCache();
  return res.data;
};
export const approveTempReport=async(id:number)=>{const normalizedId=Number(id);if(!Number.isSafeInteger(normalizedId)||normalizedId<=0)throw new Error("ID báo cáo không hợp lệ");return postTempReview("/production-temp/approve",{ids:[normalizedId]});};
export const approveSelectedTempReports=async(items:Array<number|TempReviewTarget>)=>{const targets=normalizeTempReviewTargets(items);return postTempReview("/production-temp/approve-selected",{ids:targets.map(item=>item.id),targets});};
export const rejectSelectedTempReports=async(items:Array<number|TempReviewTarget>,reason:string)=>{const targets=normalizeTempReviewTargets(items);return postTempReview("/production-temp/reject-selected",{ids:targets.map(item=>item.id),targets,reason},true);};
export interface MachineProductionEventDefectInput{defect_type_id?:number;defect_code?:string;quantity:number;responsible_worker_id:number;}
export interface MachineProductionEvent{ id:number;process_id:number;machine_id:number;machine_code:string;product_code:string;work_date:string;shift:string;physical_ok_quantity:number;physical_ng_quantity?:number;physical_counted_output:number;physical_total_output?:number;credited_output?:number;machine_time_hours:number;physical_deduction_hours?:number|string|null;maximum_output?:number;standard_output?:number;standard_source?:string|null;status:string;updated_at:string;defects?:MachineProductionEventDefectInput[];participants?:Array<{worker_id:number;machine_line_id?:number;report_id?:number}>;[key:string]:unknown;}
export interface MachineProductionEventInput{process_id:number;machine_id?:number|null;machine_code:string;product_code:string;work_date:string;shift:string;physical_ok_quantity:number;machine_time_hours:number;physical_deduction_hours?:number|null;defects?:MachineProductionEventDefectInput[];temp_machine_line_ids?:number[];}
export interface MachineProductionEventUpdate{expected_updated_at:string;physical_ok_quantity?:number;machine_time_hours?:number;physical_deduction_hours?:number|null;reason?:string;defects?:MachineProductionEventDefectInput[];}
export const createMachineProductionEvent=async(data:MachineProductionEventInput):Promise<MachineProductionEvent>=>{const res=await api.post("/machine-production-events",data);return res.data?.data??res.data;};
export const getMachineProductionEvent=async(eventId:number):Promise<MachineProductionEvent>=>{const res=await api.get(`/machine-production-events/${eventId}`);return res.data?.data??res.data;};
export const updateMachineProductionEvent=async(eventId:number,patch:MachineProductionEventUpdate):Promise<MachineProductionEvent>=>{const res=await api.put(`/machine-production-events/${eventId}`,patch);return res.data?.data??res.data;};
export const linkMachineEventParticipants=async(eventId:number,participantIds:number[])=> (await api.post(`/machine-production-events/${eventId}/participants`,{participant_ids:participantIds})).data;
export const approveMachineProductionEvent=async(eventId:number)=>(await api.post(`/machine-production-events/${eventId}/approve`)).data;
export interface ReportActionLog{id:number;report_type:"temp"|"approved";report_id:number;action:string;note?:string|null;username?:string|null;full_name?:string|null;role?:string|null;created_at:string;}
export const getTempReportActionLogs=async(id:number):Promise<ReportActionLog[]>=>{const res=await api.get(`/production-temp/${id}/logs`);return res.data?.data||[];};
export interface ExcelExportResult{months?:DesktopExcelMonthResult[];year?:string;date?:string;rootFolder?:string;success:boolean;skipped?:boolean;code?:string;reason?:string;message?:string;files?:Array<{processName?:string;processCode?:string;success?:boolean;error?:string;saved?:boolean;pendingPath?:string|null}>;[key:string]:unknown;}
export const exportSelectedApprovedExcel=async(date:string,processCodes?:string[],scope:"month"|"year"="month"):Promise<ExcelExportResult>=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("Ngày xuất Excel không hợp lệ");const isElectronRuntime=Boolean(window.ktcDesktop?.isDesktop)||navigator.userAgent.toLowerCase().includes("electron");if(isElectronRuntime){if(!window.ktcDesktop?.isDesktop||typeof window.ktcDesktop.syncAllExcel!=="function")throw new Error("Ứng dụng Desktop chưa tải được mô-đun cập nhật Excel. Hãy đóng ứng dụng và cài lại bản Desktop mới nhất.");const token=getAccessToken()||"";if(!token)throw new Error("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.");if(scope==="year"&&processCodes?.length)throw new Error("Xuất năm chỉ hỗ trợ toàn bộ công đoạn.");if(processCodes?.length&&!window.ktcDesktop.syncProcessExcel)throw new Error("Cần cập nhật Desktop để xuất riêng công đoạn.");const result=await (processCodes?.length?window.ktcDesktop.syncProcessExcel!(token,date,processCodes):window.ktcDesktop.syncAllExcel(token,date,scope)) as ExcelExportResult;if(scope==="year"&&Array.isArray(result?.months))return result;if(result?.skipped)throw new Error(result.message||"Đang có một lần cập nhật Excel khác chạy. Yêu cầu đã được xếp hàng.");if(!result?.success||result.partialSuccess||(Array.isArray(result.mirrorErrors)&&result.mirrorErrors.length>0)){const failedFiles=Array.isArray(result?.files)?result.files.filter(file=>file?.success===false).map(file=>`${file.processName||file.processCode||"File Excel"}: ${file.error||"Không xác định được lỗi"}`):[];throw new Error(failedFiles.length>0?failedFiles.join("; "):result?.message||"Không thể cập nhật file Excel tháng.");}return result;}if(scope==="year")throw new Error("Xuất Excel năm cần ứng dụng Desktop.");const response=await api.post("/reports/export-excel",{date},{responseType:"blob",timeout:180000});const contentDisposition=response.headers["content-disposition"] as string|undefined;const [year,month]=date.split("-");let fileName=`Bao-cao-san-xuat-${month}-${year}.xlsx`;if(contentDisposition){const utf8Match=contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);const normalMatch=contentDisposition.match(/filename="?([^";]+)"?/i);const encodedName=utf8Match?.[1]||normalMatch?.[1];if(encodedName){try{fileName=decodeURIComponent(encodedName);}catch{fileName=encodedName;}}}const blob=response.data instanceof Blob?response.data:new Blob([response.data],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});downloadExcelBlob(blob,fileName);return{success:true,message:"Đã tải file Excel theo tháng."};};
export const getDeductionOptionsByProcess=async(processId:number):Promise<ProductionDeduction[]>=>{const res=await api.get(`/processes/${processId}/deductions`);return res.data.data||res.data||[];}
export const getDefectOptionsByProcess=async(processId:number):Promise<ProductionDefect[]>=>{const res=await api.get(`/processes/${processId}/defects`);return res.data.data||res.data||[];}
export type MonthlyExcelStatus={selectedDate:string;yearMonth:string;ready:boolean;fileName:string;size:number;reportCount:number;generatedAt:string|null;latestUpdatedAt:string|null;};
export const getMonthlyExcelStatus=async(date:string):Promise<MonthlyExcelStatus>=>{const response=await api.get("/reports/export-excel/status",{params:{date}});return response.data.data;};

export interface GcGroupAccounting {worker_total_hours:number|string|null;worker_deduction_hours:number|string|null;group_version:number;pending_ids:number[];approved_ids:number[];can_edit:boolean;}
export const getGcGroupAccounting=async(workerId:number,requestId:string,source:"pending"|"approved"):Promise<GcGroupAccounting> => (await api.get(`/${source==="pending"?"production-temp":"production"}/gc-groups/${workerId}`,{params:{request_id:requestId}})).data.data;
export const updateGcGroupAccounting=async(workerId:number,requestId:string,source:"pending"|"approved",patch:{worker_total_hours:number;worker_deduction_hours:number;expected_group_version:number;reason:string}):Promise<GcGroupAccounting>=>{
 const response=await api.put(`/${source==="pending"?"production-temp":"production"}/gc-groups/${workerId}`,patch,{params:{request_id:requestId}});
 if(response.data?.success!==true)throw new Error("Không thể lưu nhóm Gia công");
 invalidateManagerReportCaches();return response.data.data;
};
