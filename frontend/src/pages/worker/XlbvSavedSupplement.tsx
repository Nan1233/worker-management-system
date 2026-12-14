import { kpi } from "../manager/approvedReportsPresentation";
import { fmt, xlbvSavedKpi } from "../manager/managerReportsPresentation";
import type { ProductionReport } from "../../types/production";

export default function XlbvSavedSupplement({ report }: { report: ProductionReport }) {
  if (String(report.process_code ?? "").trim().toUpperCase() !== "XLBV" && ![6,60004].includes(Number(report.process_id))) return null;
  const m=kpi(report);
  const saved=xlbvSavedKpi(report as ProductionReport & Record<string,unknown>);
  const classification=saved.classification==='DIRECT'?'Trực tiếp':saved.classification==='INDIRECT'?'Gián tiếp':saved.classification==='OUTSIDE'?'Bên ngoài':'—';
  return <section className="worker-form-card" data-testid="xlbv-saved-kpi">
    <h2 className="worker-card-title">Kết quả sản xuất đã lưu</h2>
    <div className="worker-basic-grid">{[["Tổng sản lượng",fmt(m.actual)],["Sản lượng OK",fmt(m.ok)],["Sản lượng NG",fmt(m.ng)],["Giờ thực tế",fmt(m.actualTime)],["Phân loại",classification],["Giờ kế hoạch (L)",fmt(saved.eligibleHours)],["Học việc (%)",fmt(saved.hv)],["TT định mức",fmt(saved.ttDinhMuc)],["% năng suất",fmt(saved.nangSuat)],["Điểm tháng","Xem tổng hợp theo tháng"]].map(([label,value])=><div key={label} className="worker-field-block"><span>{label}</span><strong>{value}</strong></div>)}</div>
  </section>;
}
