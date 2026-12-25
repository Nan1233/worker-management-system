import { useEffect, useMemo, useState, type ReactNode } from "react";
import { BarChart3, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Download, FileText, Filter, Gauge, HardDrive, XCircle } from "lucide-react";
import api from "../../services/api";
import { useToast } from "../../components/feedback/toastContext";
import "./Statistics.css";

type TabKey="day"|"process"|"shift"|"product"|"physical-product"|"worker"|"machine";
type Summary={
 pending_count:number; approved_count:number; total_ok:number; total_ng:number; ng_rate:number;
 processes:{id:number;process_code?:string;process_name:string}[];
 process_summary:{process_id:number;process_code?:string;process_name:string;report_count:number;ok:number;ng:number}[];
 shift_summary:{shift:string;report_count:number;ok:number;ng:number}[];
 daily_summary:{work_date:string;report_count:number;ok:number;ng:number}[];
 worker_performance:{actual_worker_hours:number|null;earned_standard_hours:number;efficiency_percent:number|null};
 product_summary:{product_code:string;quantity:number;planned_quantity:number;ok:number;ng:number;report_count:number}[];
 physical_product_summary:{product_code:string;quantity:number|null;planned_quantity:number|null;ok:number|null;ng:number|null;event_count:number}[];
 worker_summary:{worker_id:number;worker_code:string;full_name:string;report_count:number;actual_output:number|null;planned_output:number|null;worker_hours:number|null;completion_percent:number|null}[];
 machine_performance:{machine_count:number;machine_line_count:number;total_machine_hours:number|null;maximum_output:number|null;counted_output:number|null;total_ok:number|null;total_ng:number|null;efficiency_percent:number|null};
 machine_summary:{source_type:"PHYSICAL_EVENT"|"LEGACY_UNLINKED";machine_id:number;machine_code?:string;run_count:number;machine_hours:number|null;maximum_output:number|null;counted_output:number|null;ok:number|null;ng:number|null;efficiency_percent:number|null}[];
};
const EMPTY:Summary={pending_count:0,approved_count:0,total_ok:0,total_ng:0,ng_rate:0,processes:[],process_summary:[],shift_summary:[],daily_summary:[],product_summary:[],physical_product_summary:[],worker_summary:[],worker_performance:{actual_worker_hours:0,earned_standard_hours:0,efficiency_percent:0},machine_performance:{machine_count:0,machine_line_count:0,total_machine_hours:0,maximum_output:0,counted_output:0,total_ok:0,total_ng:0,efficiency_percent:0},machine_summary:[]};
const pad=(v:number)=>String(v).padStart(2,"0");
const today=()=>{const d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());};
const monthStart=()=>{const d=new Date();return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-01";};
const numberFormat=new Intl.NumberFormat("vi-VN",{maximumFractionDigits:1});
const percentFormat=new Intl.NumberFormat("vi-VN",{minimumFractionDigits:2,maximumFractionDigits:2});
const num=(v:number|null)=>v==null?"—":numberFormat.format(Number(v||0));
const pct=(v:number|null)=>v==null?"—":percentFormat.format(Number(v||0))+"%";
const totalOf=(r:{ok:number;ng:number})=>Number(r.ok||0)+Number(r.ng||0);
const rateOf=(r:{ok:number;ng:number})=>{const t=totalOf(r);return t?Number(r.ok||0)/t*100:0;};
const dateLabel=(v:string)=>{const parts=String(v).slice(0,10).split("-");return parts.length===3?parts[2]+"/"+parts[1]+"/"+parts[0]:v;};


export default function Statistics(){
 const toast=useToast();
 const [from,setFrom]=useState(monthStart()),[to,setTo]=useState(today());
 const [draftFrom,setDraftFrom]=useState(monthStart()),[draftTo,setDraftTo]=useState(today());
 const [period,setPeriod]=useState("custom"),[process,setProcess]=useState(""),[draftProcess,setDraftProcess]=useState("");
 const [tab,setTab]=useState<TabKey>("day"),[summary,setSummary]=useState<Summary>(EMPTY),[loading,setLoading]=useState(true),[page,setPage]=useState(1),[processOptions,setProcessOptions]=useState<Summary["processes"]>([]);
 const [loadError,setLoadError]=useState("");
 useEffect(()=>{
  const controller=new AbortController();
  setLoading(true);setLoadError("");
  void api.get("/dashboard/summary",{params:{from,to,...(process?{process_id:process}:{})},signal:controller.signal})
   .then(r=>{if(controller.signal.aborted)return;setSummary({...EMPTY,...(r.data?.data||{})});if(!process)setProcessOptions(r.data?.data?.processes||[]);})
   .catch(e=>{if(controller.signal.aborted)return;toast.showToast(e?.response?.data?.message||"Không thể tải thống kê","error");setSummary(EMPTY);setLoadError(e?.response?.data?.message||"Không thể tải thống kê");})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return ()=>controller.abort();
 },[from,to,process,toast]);
 const processRows=summary.process_summary;
 const shiftRows=summary.shift_summary;
 const dayRows=useMemo(()=>summary.daily_summary.filter(r=>r.report_count>0).reverse(),[summary.daily_summary]);


 const totals={ok:summary.total_ok,ng:summary.total_ng,reports:summary.approved_count};
 const total=totals.ok+totals.ng;
 const apply=()=>{if(!draftFrom||!draftTo||draftFrom>draftTo){toast.showToast("Khoảng thời gian không hợp lệ","error");return;}setFrom(draftFrom);setTo(draftTo);setProcess(draftProcess);setPage(1)};
 const quick=(value:string)=>{setPeriod(value);if(value==="custom")return;const d=new Date(),a=new Date(d),b=new Date(d);if(value==="7")a.setDate(d.getDate()-6);else if(value==="month")a.setDate(1);else if(value==="lastmonth"){a.setMonth(d.getMonth()-1,1);b.setDate(0);}const f=a.getFullYear()+"-"+pad(a.getMonth()+1)+"-"+pad(a.getDate()),t=b.getFullYear()+"-"+pad(b.getMonth()+1)+"-"+pad(b.getDate());setDraftFrom(f);setDraftTo(t);setFrom(f);setTo(t);setPage(1)};
 const exportCurrent=()=>{const rows:Record<string,unknown>[]=tab==="day"?dayRows:tab==="process"?processRows:tab==="shift"?shiftRows:tab==="machine"?summary.machine_summary:tab==="product"?summary.product_summary:tab==="physical-product"?summary.physical_product_summary:summary.worker_summary;const columns=rows.length?Object.keys(rows[0]):[];const safe=(v:unknown)=>{const value=String(v??"");return /^[=+@\\-\\t\\r]/.test(value)?"'"+value:value;};const csv=[columns.map(safe).join(","),...rows.map(r=>columns.map(c=>'"'+safe(r[c]).replace(/"/g,'""')+'"').join(","))].join("\\r\\n");const blob=new Blob(["\\uFEFF"+csv],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="KTC_ThongKe_"+tab+"_"+from+"_"+to+".csv";a.click();URL.revokeObjectURL(url);};
 const rowsPerPage=7,pageCount=Math.max(1,Math.ceil(dayRows.length/rowsPerPage)),pagedDays=dayRows.slice((page-1)*rowsPerPage,page*rowsPerPage);
 return <main className="statistics-page manager-page">
  <header className="statistics-title"><div><h1>Thống kê báo cáo</h1><p>Thống kê tổng hợp tình hình sản xuất theo thời gian và công đoạn</p></div></header>
  <section className="statistics-filter-card">
   <label><span>Khoảng thời gian</span><div className="statistics-period"><CalendarDays size={15}/><select value={period} onChange={e=>quick(e.target.value)}><option value="custom">Tùy chọn</option><option value="7">7 ngày gần nhất</option><option value="month">Tháng này</option><option value="lastmonth">Tháng trước</option></select></div></label>
   <label><span>Từ ngày</span><div className="statistics-date"><input type="date" value={draftFrom} onChange={e=>{setDraftFrom(e.target.value);setPeriod("custom")}}/><CalendarDays size={15}/></div></label>
   <label><span>Đến ngày</span><div className="statistics-date"><input type="date" value={draftTo} onChange={e=>{setDraftTo(e.target.value);setPeriod("custom")}}/><CalendarDays size={15}/></div></label>
   <label><span>Công đoạn</span><select value={draftProcess} onChange={e=>setDraftProcess(e.target.value)}><option value="">Tất cả</option>{processOptions.map(p=><option key={p.id} value={p.id}>{p.process_name}</option>)}</select></label>
   
   <button className="statistics-filter-btn" onClick={apply}><Filter size={15}/> Lọc dữ liệu</button>
  </section>
  {loading?<section className="statistics-loading"><div/><div/><div/><div/><div/></section>:loadError?<section role="alert" className="statistics-card">{loadError}</section>:<>
   <section className="statistics-kpis"><Kpi icon={<FileText/>} label="Tổng số báo cáo" value={num(totals.reports)} note="Báo cáo" kind="blue"/><Kpi icon={<CheckCircle2/>} label="Tổng sản lượng OK" value={num(totals.ok)} note="Sản phẩm" kind="green"/><Kpi icon={<XCircle/>} label="Tổng sản lượng NG" value={num(totals.ng)} note="Sản phẩm" kind="red"/><Kpi icon={<BarChart3/>} label="Tỷ lệ OK trung bình" value={pct(total?totals.ok/total*100:0)} note="Tỷ lệ" kind="blue"/><Kpi icon={<Clock3/>} label="Tổng giờ làm" value={num(summary.worker_performance.actual_worker_hours)} note="Giờ" kind="orange"/></section>
   <section className="statistics-card statistics-tabs-card"><div className="statistics-tabs">{([["day","Theo ngày"],["process","Theo công đoạn"],["shift","Theo ca làm việc"],["product","Theo sản phẩm (báo cáo)"],["physical-product","Sản phẩm máy vật lý"],["machine","Theo máy móc"],["worker","Thành tích công nhân"]] as [TabKey,string][]).map(([k,t])=><button key={k} className={tab===k?"active":""} onClick={()=>{setTab(k);setPage(1)}}>{t}</button>)}</div>
    {tab==="day"&&<DailyTable rows={pagedDays}/>} {tab==="process"&&<ProcessTable rows={processRows}/>} {tab==="shift"&&<ShiftTable rows={shiftRows}/>} {tab==="worker"&&<WorkerTable summary={summary}/>} {tab==="machine"&&<MachineTable rows={summary.machine_summary}/>} {tab==="product"&&<ProductTable rows={summary.product_summary}/>} {tab==="physical-product"&&<PhysicalProductTable rows={summary.physical_product_summary}/>} 
    <footer className="statistics-footer"><span>{tab==="day"?"Hiển thị "+(dayRows.length?((page-1)*rowsPerPage+1):0)+" đến "+Math.min(page*rowsPerPage,dayRows.length)+" của "+dayRows.length+" ngày":"Dữ liệu trong khoảng "+dateLabel(from)+" - "+dateLabel(to)}</span><div className="statistics-footer-actions"><button className="export-btn" onClick={exportCurrent}><Download size={15}/> Xuất Excel</button>{tab==="day"&&<><button className="pager" disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={15}/></button><button className="pager current">{page}</button><button className="pager" disabled={page>=pageCount} onClick={()=>setPage(p=>p+1)}><ChevronRight size={15}/></button></>}</div></footer>
   </section>
   <section className="statistics-bottom-grid"><article className="statistics-card stats-summary-card"><div className="stats-card-head"><div><span>CHẤT LƯỢNG</span><h2>Tổng quan chất lượng</h2></div></div><div className="stats-quality"><div className="stats-quality-donut" style={{background:`conic-gradient(#22a56b 0 ${total?totals.ok/total*100:0}%, #e84552 ${total?totals.ok/total*100:0}% 100%)`}}><strong>{pct(total?totals.ok/total*100:0)}</strong><small>OK</small></div><div className="stats-quality-list"><p><i className="green"/>OK <b>{num(totals.ok)}</b></p><p><i className="red"/>NG <b>{num(totals.ng)}</b></p><p><i className="blue"/>Tổng <b>{num(total)}</b></p></div></div></article><article className="statistics-card stats-summary-card"><div className="stats-card-head"><div><span>HIỆU SUẤT</span><h2>Hiệu suất máy móc</h2></div></div><div className="stats-metric-grid"><div><HardDrive/><b>{num(summary.machine_performance.machine_count)}</b><span>Máy hoạt động</span></div><div><Gauge/><b>{pct(summary.machine_performance.efficiency_percent)}</b><span>Hiệu suất máy</span></div><div><Clock3/><b>{num(summary.machine_performance.total_machine_hours)}</b><span>Giờ máy</span></div><div><BarChart3/><b>{num(summary.worker_performance.earned_standard_hours)}</b><span>Giờ chuẩn</span></div></div></article></section>
  </>}
 </main>;
}
function Kpi({icon,label,value,note,kind}:{icon:ReactNode;label:string;value:string;note:string;kind:string}){return <article className={`statistics-kpi ${kind}`}><div className="statistics-kpi-icon">{icon}</div><span>{label}</span><strong>{value}</strong><small>{note}</small></article>}
function DailyTable({rows}:{rows:Summary["daily_summary"]}){return <TableWrap><table><thead><tr><th>Ngày</th><th>Số báo cáo</th><th>Sản lượng OK</th><th>Sản lượng NG</th><th>Tổng sản lượng</th><th>Tỷ lệ OK</th><th>Giờ làm</th><th>Người duyệt</th></tr></thead><tbody>{rows.length?rows.map(r=><tr key={r.work_date}><td className="date-link">{dateLabel(r.work_date)}</td><td>{num(r.report_count)}</td><td className="ok-cell">{num(r.ok)}</td><td className="ng-cell">{num(r.ng)}</td><td>{num(totalOf(r))}</td><td className="rate-cell">{pct(rateOf(r))}</td><td>—</td><td>—</td></tr>):<EmptyRow/>}</tbody>{rows.length>0&&<tfoot><tr><td>Tổng cộng</td><td>{num(rows.reduce((n,r)=>n+r.report_count,0))}</td><td>{num(rows.reduce((n,r)=>n+r.ok,0))}</td><td>{num(rows.reduce((n,r)=>n+r.ng,0))}</td><td>{num(rows.reduce((n,r)=>n+totalOf(r),0))}</td><td>{pct(rows.reduce((n,r)=>n+totalOf(r),0)?rows.reduce((n,r)=>n+r.ok,0)/rows.reduce((n,r)=>n+totalOf(r),0)*100:0)}</td><td>—</td><td>—</td></tr></tfoot>}</table></TableWrap>}
function ProcessTable({rows}:{rows:Summary["process_summary"]}){return <TableWrap><table><thead><tr><th>Công đoạn</th><th>Số báo cáo</th><th>Sản lượng OK</th><th>Sản lượng NG</th><th>Tổng sản lượng</th><th>Tỷ lệ OK</th></tr></thead><tbody>{rows.length?rows.map(r=><tr key={r.process_id}><td className="strong-cell">{r.process_name}</td><td>{num(r.report_count)}</td><td className="ok-cell">{num(r.ok)}</td><td className="ng-cell">{num(r.ng)}</td><td>{num(totalOf(r))}</td><td className="rate-cell">{pct(rateOf(r))}</td></tr>):<EmptyRow/>}</tbody></table></TableWrap>}
function ShiftTable({rows}:{rows:Summary["shift_summary"]}){return <TableWrap><table><thead><tr><th>Ca làm việc</th><th>Số báo cáo</th><th>Sản lượng OK</th><th>Sản lượng NG</th><th>Tổng sản lượng</th><th>Tỷ lệ OK</th></tr></thead><tbody>{rows.length?rows.map(r=><tr key={r.shift}><td className="strong-cell">{r.shift}</td><td>{num(r.report_count)}</td><td className="ok-cell">{num(r.ok)}</td><td className="ng-cell">{num(r.ng)}</td><td>{num(totalOf(r))}</td><td className="rate-cell">{pct(rateOf(r))}</td></tr>):<EmptyRow/>}</tbody></table></TableWrap>}
function WorkerTable({summary}:{summary:Summary}){return <div className="worker-stat-panel"><div className="worker-stat-hero"><span className="worker-stat-icon">👥</span><div><strong>Hiệu suất tổng hợp công nhân</strong><span>Tổng hợp theo kỳ đã chọn</span></div></div><div className="worker-stat-grid"><div><b>{num(summary.worker_performance.actual_worker_hours)}</b><span>Giờ công thực tế</span></div><div><b>{num(summary.worker_performance.earned_standard_hours)}</b><span>Giờ chuẩn đạt được</span></div><div><b>{pct(summary.worker_performance.efficiency_percent)}</b><span>Hiệu suất công nhân</span></div><div><b>{num(summary.approved_count)}</b><span>Báo cáo đã duyệt</span></div></div><TableWrap><table><thead><tr><th>Mã NV</th><th>Họ tên</th><th>Báo cáo</th><th>Giờ công</th><th>TT</th><th>KH</th><th>% đạt KH</th></tr></thead><tbody>{summary.worker_summary.length?summary.worker_summary.map(r=><tr key={r.worker_id}><td>{r.worker_code}</td><td>{r.full_name}</td><td>{num(r.report_count)}</td><td>{num(r.worker_hours)}</td><td>{num(r.actual_output)}</td><td>{num(r.planned_output)}</td><td>{r.planned_output!==null&&r.planned_output>0?pct(r.completion_percent):"—"}</td></tr>):<EmptyRow/>}</tbody></table></TableWrap></div>}
function ProductTable({rows}:{rows:Summary["product_summary"]}){return <TableWrap><table><thead><tr><th>Mã sản phẩm</th><th>Báo cáo</th><th>KH</th><th>TT</th><th>OK</th><th>NG</th><th>% đạt KH</th></tr></thead><tbody>{rows.length?rows.map(r=><tr key={r.product_code}><td className="strong-cell">{r.product_code}</td><td>{num(r.report_count)}</td><td>{num(r.planned_quantity)}</td><td>{num(r.quantity)}</td><td>{num(r.ok)}</td><td>{num(r.ng)}</td><td>{r.planned_quantity>0?pct(r.quantity/r.planned_quantity*100):"—"}</td></tr>):<EmptyRow/>}</tbody></table></TableWrap>}
function MachineTable({rows}:{rows:Summary["machine_summary"]}){return <TableWrap><table><thead><tr><th>Máy móc</th><th>Nguồn dữ liệu</th><th>Số lần chạy</th><th>Giờ máy</th><th>Sản lượng</th><th>OK</th><th>NG</th><th>Hiệu suất</th></tr></thead><tbody>{rows.length?rows.map(r=><tr key={r.machine_id+":"+r.source_type}><td className="strong-cell">{r.machine_code||("Máy "+r.machine_id)}</td><td>{r.source_type==="PHYSICAL_EVENT"?"Sự kiện máy vật lý":"Dòng máy legacy (chưa liên kết sự kiện)"}</td><td>{num(r.run_count)}</td><td>{num(r.machine_hours)}</td><td>{num(r.counted_output)}</td><td className="ok-cell">{num(r.ok)}</td><td className="ng-cell">{num(r.ng)}</td><td className="rate-cell">{r.maximum_output!=null&&r.maximum_output>0?pct(r.efficiency_percent):"—"}</td></tr>):<EmptyRow/>}</tbody></table></TableWrap>}
function TableWrap({children}:{children:ReactNode}){return <div className="statistics-table-wrap">{children}</div>}
function EmptyRow(){return <tr><td colSpan={8} className="statistics-empty">Chưa có dữ liệu trong khoảng thời gian này</td></tr>}

function PhysicalProductTable({rows}:{rows:Summary["physical_product_summary"]}){
 return <TableWrap><table><thead><tr><th>Mã sản phẩm</th><th>Sự kiện máy</th><th>KH vật lý</th><th>TT vật lý</th><th>OK vật lý</th><th>NG vật lý</th><th>% đạt KH</th></tr></thead><tbody>
 {rows.length?rows.map(r=><tr key={r.product_code}><td>{r.product_code}</td><td>{num(r.event_count)}</td><td>{num(r.planned_quantity)}</td><td>{num(r.quantity)}</td><td>{num(r.ok)}</td><td>{num(r.ng)}</td><td>{pct(r.quantity==null||r.planned_quantity==null||r.planned_quantity<=0?null:r.quantity/r.planned_quantity*100)}</td></tr>):<EmptyRow/>}
 </tbody></table></TableWrap>;
}
