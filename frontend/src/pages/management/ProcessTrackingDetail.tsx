import { createDashboardRequestGate } from "./dashboardRequestGate";
import { productionToday, productionMonthRange } from "../../utils/productionCalendar";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, CalendarDays, Download, RefreshCw, Search, Activity, Factory, Users, Package, CheckCircle2, AlertTriangle } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../../services/api";
import "./ProcessTracking.css";
import "./ProcessTrackingDashboard.css";

type Process = {id:number;process_code?:string;process_name:string};
type Machine = {machine_id:number;machine_code:string;maximum_output:number;counted_output:number;ok:number;ng:number;machine_hours:number};
type Product = {product_code:string;planned_quantity:number;quantity:number;ok:number;ng:number;report_count:number};
type Worker = {worker_id:number;worker_code:string;full_name:string;planned_output:number;actual_output:number;worker_hours:number;report_count:number};
type Daily = {work_date:string;ok:number;ng:number;report_count:number};
type Summary = {product_page?:{page:number;page_size:number;has_more:boolean;total_count:number;snapshot_token:string};deduction_hours?:number|null;processes:Process[];total_ok:number;total_ng:number;daily_summary:Daily[];machine_summary:Machine[];product_summary:Product[];worker_summary:Worker[];machine_performance?:{total_machine_hours:number;machine_count:number;maximum_output?:number;counted_output?:number};worker_performance?:{worker_count:number;actual_worker_hours:number};plan_summary?:{process_id:number;planned_quantity:number}[]};
type Tab = "machine"|"product"|"worker";
const numeric=(v:unknown):number|null=>v==null||String(v).trim()===""||!Number.isFinite(Number(v))?null:Number(v);
const n=(v:number|null|undefined)=>{const x=numeric(v);return x===null?"—":x.toLocaleString("vi-VN",{maximumFractionDigits:1});};
const p=(v:number|null,d:number|null)=>{const a=numeric(v),b=numeric(d);return a!==null&&b!==null&&b>0?(a/b*100).toLocaleString("vi-VN",{maximumFractionDigits:1})+"%":"—";};
const escapeCsv=(value:unknown)=>{const raw=String(value??"");const safe=/^[=+@\-\t\r]/.test(raw)?"'"+raw:raw;return '"'+safe.replace(/"/g,'""')+'"';};
function exportCsv(rows:Record<string,unknown>[],filename:string){if(!rows.length)return;const keys=Object.keys(rows[0]);const csv=[keys.map(escapeCsv).join(","),...rows.map(r=>keys.map(k=>escapeCsv(r[k])).join(","))].join("\r\n");const url=URL.createObjectURL(new Blob(["\uFEFF"+csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);}
const rate=(actual:number|null,planned:number|null)=>{const a=numeric(actual),b=numeric(planned);return a!==null&&b!==null&&b>0?a/b*100:null;};
function BadgeRate({actual,planned}:{actual:number;planned:number}){const v=rate(actual,planned);return <span className={`ptd-rate ${v===null?"neutral":v>=100?"good":v>=90?"mid":"low"}`}>{p(actual,planned)}</span>;}
function MiniBars({items}:{items:{label:string;actual:number|null;plan:number|null}[]}){const max=Math.max(1,...items.flatMap(x=>[x.actual??0,x.plan??0]));return <div className="ptd-bars">{items.length?items.map((item,i)=><div className="ptd-bar-group" key={i} title={`${item.label}: KH ${n(item.plan)}, TT ${n(item.actual)}`}><div className="ptd-bar-pair">{item.plan!=null&&<i style={{height:`${item.plan/max*100}%`}}/>}{item.actual!=null&&<b style={{height:`${item.actual/max*100}%`}}/>}</div><small>{item.label}</small></div>):<div className="ptd-no-data">Chưa có dữ liệu biểu đồ</div>}</div>;}
export default function ProcessTrackingDetail(){
 const {processId}=useParams();const navigate=useNavigate();
 const [currentYear,currentMonth]=productionToday().split('-').map(Number);
 const years=Array.from({length:currentYear-2021+1},(_,i)=>currentYear-i);
 const [month,setMonth]=useState(currentMonth);const [year,setYear]=useState(currentYear);
 const [applied,setApplied]=useState(()=>productionMonthRange(currentMonth,currentYear));
 const [summary,setSummary]=useState<Summary|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState("");
 const [tab,setTab]=useState<Tab>("machine");const [search,setSearch]=useState("");
 const [sort,setSort]=useState("name");const [page,setPage]=useState(1);
 const [requestGate]=useState(createDashboardRequestGate);
 const load=useCallback(async()=>{
   const {signal,isCurrent}=requestGate.start();
   setLoading(true);setError("");
   try{
     const params={from:applied.from,to:applied.to,process_id:processId};
     const response=await api.get("/dashboard/summary",{params:{...params,product_page:1},signal});
     if(!isCurrent())return;
     const data=response.data?.data as Summary;
     if(!data?.processes?.some(x=>String(x.id)===String(processId)))throw new Error("Công đoạn không tồn tại hoặc nằm ngoài phạm vi được phân công.");
     if(!data.product_page?.snapshot_token||!Number.isSafeInteger(data.product_page.total_count))throw new Error("API chưa hỗ trợ phân trang sản phẩm đầy đủ.");
     const products=[...data.product_summary];
     const seen=new Set(products.map(x=>x.product_code));
     let cursor=data.product_page;
     const snapshot=cursor.snapshot_token,totalCount=cursor.total_count;
     while(cursor.has_more){
       if(!isCurrent())return;
       const next=cursor.page+1;
       const response=await api.get("/dashboard/summary",{params:{...params,product_page:next,products_only:'1',product_snapshot:snapshot},signal});
       if(!isCurrent())return;
       const chunk=response.data?.data as Summary;
       if(chunk.product_page?.page!==next||chunk.product_page.snapshot_token!==snapshot||chunk.product_page.total_count!==totalCount||!chunk.product_summary.length)throw new Error("Không thể tải đầy đủ danh sách sản phẩm.");
       for(const item of chunk.product_summary){
         if(seen.has(item.product_code))throw new Error("Dữ liệu sản phẩm thay đổi khi tải. Vui lòng làm mới.");
         seen.add(item.product_code);products.push(item);
       }
       cursor=chunk.product_page;
     }
     if(!isCurrent())return;
     if(products.length!==totalCount||seen.size!==totalCount)throw new Error("Dữ liệu sản phẩm không đầy đủ. Vui lòng tải lại.");
     setPage(1);setSummary({...data,product_summary:products});
   }catch(e:unknown){
     if(!isCurrent())return;
     const serverError=(e as {response?:{data?:{message?:string}}})?.response?.data?.message;
     setError(serverError|| (e instanceof Error?e.message:"Không thể tải dữ liệu công đoạn."));setSummary(null);
   }finally{
     if(isCurrent())setLoading(false);
   }
 },[requestGate,processId,applied.from,applied.to]);
 useEffect(()=>{void load();return requestGate.cancel;},[load,requestGate]);
 const process=summary?.processes.find(x=>String(x.id)===String(processId));
 const isCan=process?.process_code?.toUpperCase()==="CAN"||[8,60002].includes(Number(processId));
 const isEp=process?.process_code?.toUpperCase()==="EP"||[7,60003].includes(Number(processId));
 const canNumber=(v:unknown)=>v==null?"—":new Intl.NumberFormat("vi-VN",{maximumFractionDigits:2}).format(Number(v));
 const canMachine=summary?.machine_performance;
 const machines=useMemo(()=>summary?.machine_summary||[],[summary?.machine_summary]);
 const products=useMemo(()=>summary?.product_summary||[],[summary?.product_summary]);
 const workers=useMemo(()=>summary?.worker_summary||[],[summary?.worker_summary]);
 const daily=summary?.daily_summary||[];
 const totalOk=numeric(summary?.total_ok),totalNg=numeric(summary?.total_ng),total=totalOk===null||totalNg===null?null:totalOk+totalNg;
 const planned=numeric(summary?.plan_summary?.find(x=>String(x.process_id)===String(processId))?.planned_quantity);
 const rows=useMemo(()=>{const items=(tab==="machine"?machines:tab==="product"?products:workers).filter(x=>{const label=tab==="machine"?(x as Machine).machine_code:tab==="product"?(x as Product).product_code:(x as Worker).worker_code+" "+(x as Worker).full_name;return label.toLocaleLowerCase("vi").includes(search.toLocaleLowerCase("vi"));});return items.sort((a,b)=>{const ar=tab==="machine"?a as Machine:tab==="product"?a as Product:a as Worker;const br=tab==="machine"?b as Machine:tab==="product"?b as Product:b as Worker;const aa=tab==="machine"?(ar as Machine).counted_output:tab==="product"?(ar as Product).quantity:(ar as Worker).actual_output;const bb=tab==="machine"?(br as Machine).counted_output:tab==="product"?(br as Product).quantity:(br as Worker).actual_output;const ap=tab==="machine"?(ar as Machine).maximum_output:tab==="product"?(ar as Product).planned_quantity:(ar as Worker).planned_output;const bp=tab==="machine"?(br as Machine).maximum_output:tab==="product"?(br as Product).planned_quantity:(br as Worker).planned_output;if(sort==="rate")return (rate(bb,bp)??-1)-(rate(aa,ap)??-1);if(sort==="actual"){const a=numeric(aa),b=numeric(bb);return a===null?(b===null?0:1):b===null?-1:b-a;}const an=tab==="machine"?(ar as Machine).machine_code:tab==="product"?(ar as Product).product_code:(ar as Worker).worker_code;const bn=tab==="machine"?(br as Machine).machine_code:tab==="product"?(br as Product).product_code:(br as Worker).worker_code;return String(an).localeCompare(String(bn),"vi",{numeric:true});});},[tab,machines,products,workers,search,sort]);
 const pageSize=15,pageCount=Math.max(1,Math.ceil(rows.length/pageSize));const visible=rows.slice((page-1)*pageSize,page*pageSize);
 const chartDays=daily.slice(-12).map(x=>({label:x.work_date.slice(5).split("-").reverse().join("/"),actual:numeric(x.ok)===null||numeric(x.ng)===null?null:Number(x.ok)+Number(x.ng),plan:null}));
 const chartMachines=[...machines].filter(x=>x.maximum_output>0).sort((a,b)=>(rate(b.counted_output,b.maximum_output)||0)-(rate(a.counted_output,a.maximum_output)||0)).slice(0,5);
 const chartData=tab==="machine"?machines.slice(0,12).map(x=>({label:x.machine_code||String(x.machine_id),actual:x.counted_output,plan:x.maximum_output})):tab==="product"?products.slice(0,12).map(x=>({label:x.product_code,actual:x.quantity,plan:x.planned_quantity})):workers.slice(0,12).map(x=>({label:x.worker_code,actual:x.actual_output,plan:x.planned_output}));
 const csvRows=rows.map(x=>tab==="machine"?{"Mã máy":(x as Machine).machine_code,"KH":(x as Machine).maximum_output,"TT":(x as Machine).counted_output,"OK":(x as Machine).ok,"NG":(x as Machine).ng,"Giờ máy":(x as Machine).machine_hours,"% đạt":p((x as Machine).counted_output,(x as Machine).maximum_output)}:tab==="product"?{"Mã SP":(x as Product).product_code,"KH":(x as Product).planned_quantity,"TT":(x as Product).quantity,"OK":(x as Product).ok,"NG":(x as Product).ng,"% đạt":p((x as Product).quantity,(x as Product).planned_quantity)}:{"Mã NV":(x as Worker).worker_code,"Họ tên":(x as Worker).full_name,"KH":(x as Worker).planned_output,"TT":(x as Worker).actual_output,"Giờ công":(x as Worker).worker_hours,"% đạt":p((x as Worker).actual_output,(x as Worker).planned_output)});
 return <main className="process-tracking-page ptd-dashboard">
 <button className="process-tracking-back" onClick={()=>navigate("..")} type="button"><ArrowLeft size={15}/> Danh sách công đoạn</button>
 <header className="ptd-heading"><div className="ptd-heading-title"><span className="ptd-heading-icon"><Factory size={23}/></span><div><h1>{process?.process_name||"Gia công"}</h1><p>Theo dõi sản lượng, hiệu suất máy và thành tích công nhân</p></div></div><div className="ptd-filters"><label>Tháng<select value={month} onChange={e=>setMonth(Number(e.target.value))}>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>Tháng {i+1}</option>)}</select></label><label>Năm<select value={year} onChange={e=>setYear(Number(e.target.value))}>{years.map(y=><option key={y} value={y}>{y}</option>)}</select></label><button className="ptd-primary" onClick={()=>{const range=productionMonthRange(month,year);if(range.from===applied.from&&range.to===applied.to){void load();return;}requestGate.cancel();setLoading(true);setApplied(range);}}><CalendarDays size={15}/> Lọc dữ liệu</button><button className="ptd-icon-button" onClick={()=>void load()} title="Làm mới" aria-label="Làm mới" disabled={loading}><RefreshCw size={17}/></button></div></header>
 {loading?<div className="process-tracking-state">Đang tải dữ liệu…</div>:error?<div className="process-tracking-state error" role="alert">{error}</div>:<>
 <div className="ptd-period">Dữ liệu đã duyệt · {applied.from.split("-").reverse().join("/")} – {applied.to.split("-").reverse().join("/")}</div>
 <section className="ptd-kpis"><article><span className="ptd-kpi-icon blue"><Package/></span><div><small>Kế hoạch (KH)</small><strong>{n(planned)} <em>{isCan?"kg":"sp"}</em></strong></div></article><article><span className="ptd-kpi-icon green"><CheckCircle2/></span><div><small>Thực tế (TT)</small><strong>{n(total)} <em>{isCan?"kg":"sp"}</em></strong></div></article><article><span className="ptd-kpi-icon blue"><Activity/></span><div><small>Hoàn thành KH</small><strong className="green-text">{p(total,planned)}</strong></div></article><article><span className="ptd-kpi-icon red"><AlertTriangle/></span><div><small>Tỷ lệ NG</small><strong className="red-text">{p(totalNg,total)} <em>({n(totalNg)} {isCan?"kg":"sp"})</em></strong></div></article></section>
 {(isCan||isEp)&&<section className="ptd-kpis" aria-label={isCan?"KPI Cán":"KPI Ép"}><article><div><small>KQSX</small><strong>{summary?.total_ok==null||summary?.total_ng==null?"—":canNumber(Number(summary.total_ok)+Number(summary.total_ng))} {isCan?"kg":"sp"}</strong></div></article><article><div><small>OK / NG</small><strong>{canNumber(summary?.total_ok)} / {canNumber(summary?.total_ng)} {isCan?"kg":"sp"}</strong></div></article><article><div><small>Định mức kế hoạch</small><strong>{canNumber(summary?.plan_summary?.find(x=>String(x.process_id)===String(processId))?.planned_quantity)} {isCan?"kg":"sp"}</strong></div></article><article><div><small>Hiệu suất máy</small><strong>{canMachine?.maximum_output&&canMachine.counted_output!=null?canNumber(canMachine.counted_output/canMachine.maximum_output*100)+"%":"—"}</strong></div></article><article><div><small>Giờ máy</small><strong>{canNumber(canMachine?.total_machine_hours)} giờ</strong></div></article><article><div><small>Giờ công</small><strong>{canNumber(summary?.worker_performance?.actual_worker_hours)} giờ</strong></div></article><article><div><small>Khấu trừ</small><strong>{canNumber(summary?.deduction_hours)} giờ</strong></div></article></section>}
 <section className="ptd-charts"><article className="ptd-panel ptd-daily"><h2>Sản lượng theo ngày</h2><div className="ptd-legend"><span><i className="actual"/> Thực tế (OK + NG)</span></div><MiniBars items={chartDays}/></article><article className="ptd-panel"><h2>Cơ cấu sản lượng</h2><div className="ptd-quality"><div className="ptd-donut" style={{background:total!==null&&total>0&&totalOk!==null?`conic-gradient(#277cf0 ${totalOk/total*100}%,#ed4d59 0)`:"#e5e7eb"}}><div><b>{n(total)}</b><small>{isCan?"kg":"sp"}</small></div></div><div className="ptd-quality-legend"><span>🔵 OK: {n(totalOk)}</span><span>🔴 NG: {n(totalNg)}</span></div></div></article><article className="ptd-panel"><h2>Top 5 máy theo % hoàn thành</h2><div className="ptd-ranking">{chartMachines.length?chartMachines.map((m,i)=><div key={m.machine_id}><span>{i+1}</span><strong>{m.machine_code}</strong><BadgeRate actual={m.counted_output} planned={m.maximum_output}/></div>):<p>Chưa có dữ liệu máy</p>}</div></article></section>
 <section className="ptd-panel ptd-data"><div className="ptd-toolbar"><div className="ptd-tabs" role="tablist" aria-label="Phân tích sản xuất">{([["machine","Máy móc",Factory],["product","Sản phẩm",Package],["worker","Công nhân",Users]] as const).map(([key,label,Icon])=><button type="button" role="tab" aria-selected={tab===key} className={tab===key?"active":""} key={key} onClick={()=>{setTab(key);setPage(1);setSearch("");}}><Icon size={16}/>{label}</button>)}</div><button className="ptd-export" disabled={!rows.length} onClick={()=>exportCsv(csvRows,`KTC_${process?.process_code||processId}_${tab}_${applied.from}_${applied.to}.csv`)}><Download size={16}/> Xuất Excel (CSV)</button></div>
 <div className="ptd-data-controls"><label className="ptd-search"><Search size={16}/><input placeholder="Tìm máy, sản phẩm hoặc công nhân…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}}/></label><select value={sort} onChange={e=>{setSort(e.target.value);setPage(1);}} aria-label="Sắp xếp"><option value="name">Theo mã</option><option value="rate">% hoàn thành cao nhất</option><option value="actual">Sản lượng cao nhất</option></select><span>{rows.length} kết quả</span></div>
 <div className="ptd-tab-chart"><h3>So sánh KH – TT {tab==="machine"?"theo máy":tab==="product"?"theo sản phẩm":"theo công nhân"}</h3><div className="ptd-legend"><span><i className="plan"/> Kế hoạch</span><span><i className="actual"/> Thực tế</span></div><MiniBars items={chartData}/></div>
 <div className="tracking-table-wrap ptd-table"><table><thead><tr><th>STT</th>{tab==="machine"?<><th>Máy</th><th>KH ({isCan?"kg":"sp"})</th><th>TT ({isCan?"kg":"sp"})</th><th>OK</th><th>NG</th><th>% hoàn thành</th><th>Giờ máy (h)</th></>:tab==="product"?<><th>Mã sản phẩm</th><th>KH ({isCan?"kg":"sp"})</th><th>TT ({isCan?"kg":"sp"})</th><th>OK</th><th>NG</th><th>% hoàn thành</th></>:<><th>Mã NV</th><th>Họ và tên</th><th>KH ({isCan?"kg":"sp"})</th><th>TT ({isCan?"kg":"sp"})</th><th>% hoàn thành</th><th>Giờ công (h)</th></>}</tr></thead><tbody>{visible.length?visible.map((item,i)=>{if(tab==="machine"){const m=item as Machine;return <tr key={m.machine_id}><td>{(page-1)*pageSize+i+1}</td><td><b>{m.machine_code||m.machine_id}</b></td><td>{n(m.maximum_output)}</td><td>{n(m.counted_output)}</td><td>{n(m.ok)}</td><td>{n(m.ng)}</td><td><BadgeRate actual={m.counted_output} planned={m.maximum_output}/></td><td>{n(m.machine_hours)}</td></tr>;}if(tab==="product"){const x=item as Product;return <tr key={x.product_code}><td>{(page-1)*pageSize+i+1}</td><td><b>{x.product_code}</b></td><td>{n(x.planned_quantity)}</td><td>{n(x.quantity)}</td><td>{n(x.ok)}</td><td>{n(x.ng)}</td><td><BadgeRate actual={x.quantity} planned={x.planned_quantity}/></td></tr>;}const w=item as Worker;return <tr key={w.worker_id}><td>{(page-1)*pageSize+i+1}</td><td><b>{w.worker_code}</b></td><td>{w.full_name}</td><td>{n(w.planned_output)}</td><td>{n(w.actual_output)}</td><td><BadgeRate actual={w.actual_output} planned={w.planned_output}/></td><td>{n(w.worker_hours)}</td></tr>;}):<tr><td colSpan={9} className="tracking-empty">Không có dữ liệu phù hợp</td></tr>}</tbody></table></div>
 <footer className="ptd-pagination"><span>Trang {page}/{pageCount}</span><div><button disabled={page===1} onClick={()=>setPage(x=>x-1)}>Trước</button><button disabled={page>=pageCount} onClick={()=>setPage(x=>x+1)}>Sau</button></div></footer>
 
 <p className="ptd-footnote">Số liệu lấy từ báo cáo đã duyệt. KH–TT công nhân và sản lượng vật lý máy là hai chỉ tiêu khác nhau; không cộng trực tiếp với nhau. CSV xuất các dòng trong bộ lọc hiện tại.</p>
 </section></>}
 </main>;
}
