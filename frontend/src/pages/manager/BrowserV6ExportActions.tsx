import { useEffect, useRef, useState } from "react";
import { browserV6Enabled, downloadBrowserV6 } from "../../services/browserV6Export";
import { getApprovedReports } from "../../services/productionService";
import DesktopExcelNotice from "../../components/system/DesktopExcelNotice";
import { getToday } from "./managerReportDateLogic";

export default function BrowserV6ExportActions(){
 const [enabled,setEnabled]=useState(false);
 const [month,setMonth]=useState(getToday().slice(0,7));
 const [processId,setProcessId]=useState("");
 const [processes,setProcesses]=useState<Array<{id:number;process_name:string;process_code?:string}>>([]);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const active=useRef<AbortController|null>(null);
 useEffect(()=>{
  const controller=new AbortController();
  void browserV6Enabled(controller.signal).then(value=>{if(!controller.signal.aborted)setEnabled(value);}).catch(()=>{});
  return ()=>{controller.abort();active.current?.abort();};
 },[]);
 useEffect(()=>{
  if(!enabled)return;
  let cancelled=false;
  void getApprovedReports({dateFrom:month+"-01",dateTo:month+"-01",page:1,pageSize:1,includeMeta:true}).then(result=>{
   if(cancelled)return;
   const items=(result.processes||[]).filter(p=>Number.isSafeInteger(Number(p.id))&&Number(p.id)>0);
   setProcesses(items);setProcessId(previous=>items.some(p=>String(p.id)===previous)?previous:"");
  }).catch(()=>{if(!cancelled){setProcesses([]);setProcessId("");setMessage("Không tải được công đoạn được phân quyền.");}});
  return ()=>{cancelled=true;};
 },[enabled,month]);
 async function run(){
  if(active.current||!processes.some(p=>String(p.id)===processId))return;
  const controller=new AbortController();active.current=controller;setBusy(true);setMessage("");
  try{const name=await downloadBrowserV6(month,Number(processId),controller.signal);if(!controller.signal.aborted)setMessage("Đã gửi tải file "+name);}
  catch(error){if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:"Không thể xuất Excel.");}
  finally{if(active.current===controller){active.current=null;setBusy(false);}}
 }
 if(!enabled)return <DesktopExcelNotice compact />;
 return <section aria-label="Xuất Excel Web" style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:8,padding:"8px 0"}}>
  <label>Tháng <input type="month" value={month} disabled={busy} onChange={e=>{setMonth(e.target.value);setProcesses([]);setProcessId("");}} /></label>
  <label>Công đoạn <select value={processId} disabled={busy} onChange={e=>setProcessId(e.target.value)}><option value="">Chọn công đoạn</option>{processes.map(p=><option key={p.id} value={p.id}>{p.process_name||p.process_code}</option>)}</select></label>
  <button type="button" aria-busy={busy} disabled={busy||!processId||!month} onClick={()=>void run()}>{busy?"Đang xuất…":"Xuất Excel theo công đoạn"}</button>
  {busy&&<button type="button" onClick={()=>active.current?.abort()}>Hủy</button>}
  {message&&<span role="status">{message}</span>}
 </section>;
}
