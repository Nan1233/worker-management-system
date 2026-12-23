import {useEffect,useState,useRef} from "react";
import axios from "axios";
import {getGcGroupAccounting,updateGcGroupAccounting,type GcGroupAccounting} from "../../../services/productionService";
import {gcWorkerHours} from "../gcWorkerHours";
export default function GcGroupEditPanel({workerId,requestId,source,disabled,onSaved,onBusy}:{workerId:number;requestId:string;source:"pending"|"approved";disabled:boolean;onSaved:()=>void;onBusy:(busy:boolean)=>void}){
 const [group,setGroup]=useState<GcGroupAccounting|null>(null);
 const [total,setTotal]=useState(""),[deduction,setDeduction]=useState(""),[reason,setReason]=useState("");
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false);
 const lock=useRef(false);
 const hydrate=(g:GcGroupAccounting)=>{setGroup(g);setTotal(String(g.worker_total_hours??""));setDeduction(String(g.worker_deduction_hours??""));setConflict(false);};
 const load=async()=>{if(lock.current)return;lock.current=true;setBusy(true);onBusy(true);setError("");try{hydrate(await getGcGroupAccounting(workerId,requestId,source));}catch(e){setGroup(null);setError(axios.isAxiosError(e)?e.response?.data?.message||"Không tải được nhóm":"Không tải được nhóm");}finally{lock.current=false;setBusy(false);onBusy(false);}};
 useEffect(()=>{let active=true;setBusy(true);getGcGroupAccounting(workerId,requestId,source).then(g=>{if(active)hydrate(g);}).catch(()=>{if(active)setError("Không tải được dữ liệu nhóm Gia công.");}).finally(()=>{if(active)setBusy(false);});return()=>{active=false;};},[workerId,requestId,source]);
 const hours=gcWorkerHours(total,deduction);
 const save=async()=>{if(lock.current||disabled||conflict||!group?.can_edit||!hours||!reason.trim())return;lock.current=true;setBusy(true);onBusy(true);setError("");
 try{hydrate(await updateGcGroupAccounting(workerId,requestId,source,{worker_total_hours:hours.worker_total_hours,worker_deduction_hours:hours.worker_deduction_hours,expected_group_version:group.group_version,reason:reason.trim()}));setReason("");onSaved();}
 catch(e){if(axios.isAxiosError(e)&&e.response?.status===409){setConflict(true);setError("Dữ liệu nhóm đã thay đổi. Tải lại phiên bản mới trước khi lưu.");}else setError(axios.isAxiosError(e)?e.response?.data?.message||"Không lưu được nhóm":"Không lưu được nhóm");}
 finally{lock.current=false;setBusy(false);}};
 const editable=!!group?.can_edit&&!disabled&&!busy&&!conflict;
 return <section className="worker-form-card"><h2 className="worker-card-title">Giờ công nhân theo nhóm</h2>
 {error&&<p role="alert">{error}</p>}
 <button type="button" disabled={busy||disabled} onClick={()=>void load()}>Tải lại nhóm</button>
 {group&&<><p>Phiên bản {group.group_version} · Pending: {group.pending_ids.join(", ")||"Không có"} · Approved: {group.approved_ids.join(", ")||"Không có"}</p>
 <p>Lưu riêng nhóm sẽ cập nhật toàn bộ báo cáo trên, không lưu các thay đổi khác của biểu mẫu.</p>
 <label>Tổng giờ công<input type="number" min="0" max="12" step="0.0001" value={total} disabled={!editable} onChange={e=>setTotal(e.target.value)}/></label>
 <label>Khấu trừ công nhân<input type="number" min="0" max="12" step="0.0001" value={deduction} disabled={!editable} onChange={e=>setDeduction(e.target.value)}/></label>
 <p>Giờ công thực tế: {hours?.net??"Chưa xác định"}</p>
 <label>Lý do<textarea value={reason} maxLength={500} disabled={!editable} onChange={e=>setReason(e.target.value)}/></label>
 <button type="button" disabled={!editable||!hours||!reason.trim()} onClick={()=>void save()}>Lưu riêng giờ công nhóm</button></>}
 </section>;
}
