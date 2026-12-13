import { kpi } from "../manager/approvedReportsPresentation";
import { fmt, pct } from "../manager/managerReportsPresentation";
import type { ProductionReport } from "../../types/production";
import WorkerReportEditV2 from "./WorkerReportEditV2";
import WorkerReportEditCallout from "./WorkerReportEditCallout";

function approvedGcProductSupplement(report: ProductionReport) {
  if (String(report.status || "").toLowerCase() !== "approved" ||
      String(report.process_code || "").toUpperCase() !== "GC" ||
      String(report.operation_mode || "").toUpperCase() !== "MANUAL" ||
      report.machine_lines?.length) return null;
  const metrics = kpi(report);
  return <section className="worker-form-card" data-testid="worker-approved-gc-kpi">
    <h2 className="worker-card-title">Kết quả sản xuất</h2>
    <div className="worker-basic-grid">
      {[
        ["TT định mức", fmt(metrics.ttDinhMuc)],
        ["Tổng sản lượng", fmt(metrics.actual)],
        ["Sản lượng OK", fmt(metrics.ok)],
        ["Sản lượng NG", fmt(metrics.ng)],
        ["% năng suất", metrics.ttDinhMuc !== null && metrics.ttDinhMuc > 0 ? pct(metrics.nangSuat) : "—"],
        ["Học việc", pct(metrics.hv)]
      ].map(([label,value]) => <div className="worker-field-block" key={label}><span className="worker-field-label">{label}</span><strong>{value}</strong></div>)}
    </div>
  </section>;
}

/**
 * Detail view intentionally reuses the exact same worker report form as the
 * edit screen. This prevents the detail/edit/input screens from drifting in
 * fields, machine/product layout, NG/deduction sections or styling.
 *
 * The form itself is made read-only here; the dedicated /edit route remains
 * the only place where the worker can modify and save the report.
 */
export function xlbvSavedSupplement(report: ProductionReport) {
  if (String(report.process_code ?? "").trim().toUpperCase() !== "XLBV" && ![6,60004].includes(Number(report.process_id))) return null;
  const m=kpi(report);
  return <section className="worker-form-card" data-testid="xlbv-saved-kpi">
    <h2 className="worker-card-title">Kết quả sản xuất đã lưu</h2>
    <div className="worker-basic-grid">{[["Tổng sản lượng",fmt(m.actual)],["Sản lượng OK",fmt(m.ok)],["Sản lượng NG",fmt(m.ng)],["Giờ thực tế",fmt(m.actualTime)],["TT định mức","—"],["% năng suất","—"],["Điểm","—"]].map(([label,value])=><div key={label} className="worker-field-block"><span>{label}</span><strong>{value}</strong></div>)}</div>
  </section>;
}
function approvedWorkerSupplement(report: ProductionReport) {
  const xlbv=xlbvSavedSupplement(report);if(xlbv)return xlbv;
  if (String(report.status || "").toLowerCase() === "approved" &&
      ((["MAI", "DO"].includes(String(report.process_code || "").toUpperCase()) &&
      String(report.operation_mode || "").toUpperCase() === "MACHINE") ||
      ["K1", "K2"].includes(String(report.process_code || "").toUpperCase()))) {
    const metrics = kpi(report);
    return <section className="worker-form-card" data-testid={`worker-approved-${String(report.process_code).toLowerCase()}-kpi`}>
      <h2 className="worker-card-title">Kết quả sản xuất</h2>
      <div className="worker-basic-grid">
        {[
          ["TT định mức", fmt(metrics.ttDinhMuc)],
          ["Tổng sản lượng", fmt(metrics.actual)],
          ["Sản lượng OK", fmt(metrics.ok)],
          ["Sản lượng NG", fmt(metrics.ng)],
          ["% năng suất", metrics.ttDinhMuc !== null && metrics.ttDinhMuc > 0 ? pct(metrics.nangSuat) : "—"],
          ["Học việc", pct(metrics.hv)]
        ].map(([label,value]) => <div className="worker-field-block" key={label}><span className="worker-field-label">{label}</span><strong>{value}</strong></div>)}
      </div>
    </section>;
  }
  return approvedGcProductSupplement(report);
}

export default function ProductionDetail() {
  return (
    <div className="worker-report-detail-readonly">
      <style>{`
        .worker-report-detail-readonly .worker-form-container {
          pointer-events: none;
        }
        .worker-report-detail-readonly .worker-form-container > .worker-form-card:first-child:not([data-testid^="worker-approved-"]) {
          display: none;
        }
        .worker-report-detail-readonly .worker-action-group {
          display: none !important;
        }
        .worker-report-detail-readonly .worker-sticky-date {
          pointer-events: none;
        }
        .worker-report-detail-readonly .worker-form-title-row h1 {
          font-size: 0 !important;
        }
        .worker-report-detail-readonly .worker-form-title-row h1::after {
          content: "Chi tiết báo cáo sản xuất";
          font-size: 18px;
        }
        @media (max-width: 680px) {
          .worker-report-detail-readonly .worker-form-title-row h1::after {
            font-size: 16px;
          }
        }
      `}</style>
      <WorkerReportEditCallout />
      <WorkerReportEditV2 reportSupplement={approvedWorkerSupplement} />
    </div>
  );
}
