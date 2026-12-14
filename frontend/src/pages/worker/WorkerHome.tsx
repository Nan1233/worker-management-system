import { formatReportDate } from "../../utils/formatReportDate";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { BarChart3, Bell, CalendarDays, CheckCircle2, ChevronRight, ClipboardList, ClipboardPenLine, Clock3, History, XCircle } from "lucide-react";
import { clearAuthSession, getStoredUser } from "../../utils/authStorage";
import { getCurrentWorker } from "../../services/workerService";
import { getMyTempReports } from "../../services/productionService";
import type { WorkerProfile } from "../../types/worker";
import type { ProductionReport } from "../../types/production";
import { calculateWorkerHomeTodayStats, getWorkerReportNg } from "./workerHomeStats";
import "./WorkerHome.css";

const formatNumber = (value: unknown) => new Intl.NumberFormat("vi-VN").format(Number(value ?? 0));
const formatPercent = (value: unknown) => `${Math.max(0, Math.min(100, Number(value ?? 0))).toLocaleString("vi-VN", { maximumFractionDigits: 0 })}%`;
const formatHours = (value: unknown) => {
  const hours = Number(value ?? 0);
  if (!Number.isFinite(hours) || hours <= 0) return "0 giờ";
  return hours.toLocaleString("vi-VN", { maximumFractionDigits: 2 }) + " giờ";
};

// Legacy GC machine lines may carry the effective time when the report-level field is zero.
type WorkerMachineLine = {
  machine_time_hours?: number | string;
  machineTimeHours?: number | string;
  deduction_time_hours?: number | string;
  deductionTimeHours?: number | string;
  deductions_json?: string | WorkerDeduction[];
  deductions?: WorkerDeduction[];
};
type WorkerDeduction = {
  minutes?: number | string;
  deduction_minutes?: number | string;
  hours?: number | string;
};

const getMachineLines = (report: ProductionReport): WorkerMachineLine[] => {
  const legacy = report as ProductionReport & {
    machine_lines?: WorkerMachineLine[];
    machineLines?: WorkerMachineLine[];
  };
  if (Array.isArray(legacy.machine_lines)) return legacy.machine_lines;
  return Array.isArray(legacy.machineLines) ? legacy.machineLines : [];
};

const getDeductions = (line: WorkerMachineLine): WorkerDeduction[] => {
  if (Array.isArray(line.deductions_json)) return line.deductions_json;
  if (Array.isArray(line.deductions)) return line.deductions;
  if (typeof line.deductions_json !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(line.deductions_json);
    return Array.isArray(parsed) ? parsed as WorkerDeduction[] : [];
  } catch {
    return [];
  }
};

const getReportActualHours = (report: ProductionReport): number => {
  const actual = Number(report.actual_time ?? 0);
  if (Number.isFinite(actual) && actual > 0) return actual;

  const lines = getMachineLines(report);
  if (lines.length) {
    const totals = lines.reduce((sum, line) => {
      const gross = Math.max(0, Number(line.machine_time_hours ?? line.machineTimeHours ?? 0) || 0);
      let deduction = Number(line.deduction_time_hours ?? line.deductionTimeHours);
      if (!Number.isFinite(deduction) || deduction < 0) {
        deduction = getDeductions(line).reduce(
          (hours, item) => hours + Math.max(
            0,
            Number(item.minutes ?? item.deduction_minutes ?? (Number(item.hours) || 0) * 60) || 0,
          ) / 60,
          0,
        );
      }
      return {
        gross: sum.gross + gross,
        deduction: sum.deduction + Math.min(gross, Math.max(0, deduction)),
      };
    }, { gross: 0, deduction: 0 });
    if (totals.gross > 0) return Math.max(0, totals.gross - totals.deduction);
  }

  const total = Number(report.total_time ?? 0);
  return Number.isFinite(total) && total > 0 ? total : 0;
};

const formatDate = (value?: string) => formatReportDate(value, "--/--/----");
const formatWeekday = (date: Date) => new Intl.DateTimeFormat("vi-VN", { weekday: "long" }).format(date).replace(/^./, (c) => c.toUpperCase());

const statusMeta = (status?: string) => {
  switch (status) {
    case "approved": return { label: "Đã duyệt", className: "approved" };
    case "rejected": return { label: "Từ chối", className: "rejected" };
    case "need_fix": return { label: "Cần sửa", className: "need-fix" };
    default: return { label: "Đã gửi", className: "pending" };
  }
};

export default function WorkerHome() {
  const navigate = useNavigate();
  const [worker, setWorker] = useState<WorkerProfile | null>(null);
  const [reports, setReports] = useState<ProductionReport[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [reportsError, setReportsError] = useState(false);
  const [reportsAttempt, setReportsAttempt] = useState(0);

  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  useEffect(() => {
    let alive = true;
    const user = getStoredUser();
    if (!user || user.role !== "worker") {
      clearAuthSession({ bumpEpoch: false });
      navigate("/login", { replace: true });
      return () => { alive = false; };
    }

    // Render the home shell immediately; profile and report data load independently.
    void getCurrentWorker().then((workerData) => {
      if (alive) setWorker(workerData);
    }).catch((err: unknown) => {
      if (!alive) return;
      if (axios.isAxiosError(err) && err.response?.status === 401) {
        clearAuthSession({ bumpEpoch: false });
        navigate("/login", { replace: true });
      }
    });

    return () => { alive = false; };
  }, [navigate]);

  useEffect(() => {
    if (getStoredUser()?.role !== "worker") return;
    let alive = true;
    setReportsLoading(true);
    setReportsError(false);
    void getMyTempReports().then((reportData) => {
      if (alive) { setReports(Array.isArray(reportData) ? reportData : []); setReportsError(false); }
    }).catch(() => {
      // Never silently represent a network failure as an empty production history.
      if (alive) setReportsError(true);
    }).finally(() => {
      if (alive) setReportsLoading(false);
    });

    return () => { alive = false; };
  }, [reportsAttempt]);

  const todayReports = useMemo(() => reports
    .filter((report) => String(report.work_date || "").slice(0, 10) === todayKey)
    .sort((a, b) => String(b.entry_date || b.work_date).localeCompare(String(a.entry_date || a.work_date))), [reports, todayKey]);

  const todayStats = useMemo(
    () => calculateWorkerHomeTodayStats(todayReports, getReportActualHours),
    [todayReports],
  );

  const trainingPercent = Number(worker?.training_percent ?? 0);
  const displayReports = todayReports.length ? todayReports.slice(0, 4) : reports.slice(0, 4);
  const greetingName = worker?.full_name || "Công nhân";

  return (
    <main className="worker-home-page">
      <div className="worker-home-shell">
        <section className="worker-home-welcome">
          <div className="worker-home-welcome-copy">
            <span className="worker-home-date">{formatWeekday(today)}, {formatDate(todayKey)}</span>
            <h1>Chào bạn, <strong>{greetingName}!</strong></h1>
            <div className="worker-home-identity">
              <span>KTC-{worker?.worker_code || "--"}</span>
              <span className="worker-home-training">HV: {formatPercent(trainingPercent)}</span>
            </div>
          </div>
        </section>

        <section className="worker-home-today card" aria-label="Tổng quan hôm nay">
          <div className="worker-home-section-title">
            <div className="worker-home-section-heading"><span className="worker-home-section-mark" /> <span>Tổng quan hôm nay</span></div>
            <div className="worker-home-date-filter"><CalendarDays size={19} /><span>{formatDate(todayKey)}</span><ChevronRight size={17} /></div>
          </div>
          <div className="worker-home-metrics" aria-busy={reportsLoading} aria-label={reportsError ? "Không thể tải số liệu hôm nay" : "Số liệu hôm nay"}>
            <div className="metric ok"><CheckCircle2 size={27} /><strong>{reportsLoading || reportsError ? "—" : formatNumber(todayStats.ok)}</strong><span>OK</span></div>
            <div className="metric ng"><XCircle size={27} /><strong>{reportsLoading || reportsError ? "—" : formatNumber(todayStats.ng)}</strong><span>NG</span></div>
            <div className="metric time"><Clock3 size={27} /><strong>{reportsLoading || reportsError ? "—" : formatHours(todayStats.time).replace(" giờ", "")}</strong><span>Giờ làm</span></div>
            <div className="metric reports"><ClipboardList size={27} /><strong>{reportsLoading || reportsError ? "—" : todayStats.reportCount}</strong><span>Báo cáo</span></div>
          </div>
        </section>

        <section className="worker-home-actions" aria-label="Thao tác nhanh">
          <button type="button" className="worker-home-action primary" onClick={() => navigate("/worker/process/select")}>
            <span className="worker-home-action-icon"><ClipboardPenLine size={27} /></span>
            <span><strong>Nhập báo cáo</strong><small>Tạo báo cáo mới</small></span>
            <span className="worker-home-action-arrow"><ChevronRight size={19} /></span>
          </button>
          <button type="button" className="worker-home-action" onClick={() => navigate("/worker/history")}>
            <span className="worker-home-action-icon"><History size={27} /></span>
            <span><strong>Lịch sử báo cáo</strong><small>Xem báo cáo đã gửi</small></span>
            <span className="worker-home-action-arrow"><ChevronRight size={19} /></span>
          </button>
          <button type="button" className="worker-home-action" onClick={() => navigate("/worker/statistics")}>
            <span className="worker-home-action-icon"><BarChart3 size={27} /></span>
            <span><strong>Thống kê của tôi</strong><small>Xem hiệu suất</small></span>
            <span className="worker-home-action-arrow"><ChevronRight size={19} /></span>
          </button>
          <button type="button" className="worker-home-action" onClick={() => navigate("/worker/notifications")}>
            <span className="worker-home-action-icon notification"><Bell size={27} /></span>
            <span><strong>Thông báo</strong><small>Xem thông báo mới</small></span>
            <span className="worker-home-action-arrow"><ChevronRight size={19} /></span>
          </button>
        </section>

        <section className="worker-home-reports card">
          <div className="worker-home-section-title">
            <div className="worker-home-section-heading"><span className="worker-home-section-mark" /> <span>Báo cáo gần đây</span></div>
            <button type="button" className="worker-home-see-all" onClick={() => navigate("/worker/history")}>Xem tất cả <ChevronRight size={15} /></button>
          </div>
          <div className="worker-home-report-list">
            {reportsLoading ? <div className="worker-home-empty" role="status" aria-live="polite">Đang tải báo cáo gần đây...</div> : reportsError ? <div className="worker-home-empty" role="alert">Không thể tải lịch sử báo cáo. <button type="button" onClick={() => setReportsAttempt(value => value + 1)}>Thử lại</button></div> : displayReports.length ? displayReports.map((report) => {
              const status = statusMeta(report.status);
              const reportTime = getReportActualHours(report);
              return (
                <button type="button" className="worker-home-report" key={report.id ?? `${report.work_date}-${report.machine_no}-${report.product_name}`} onClick={() => report.id && navigate(`/worker/history/${report.id}`)}>
                  <span className="worker-home-report-date"><strong>{formatDate(report.work_date).slice(0, 5)}</strong><small>{formatDate(report.work_date).slice(6)}</small></span>
                  <span className="worker-home-report-main"><strong>{report.process_name || report.process_code || "Sản xuất"}{report.machine_no ? ` - Máy ${report.machine_no}` : ""}</strong><small>{report.product_name || "Sản phẩm"} · {formatHours(reportTime)}</small></span>
                  <span className="worker-home-report-output"><b>{formatNumber(report.tt_ok ?? 0)} OK</b><b>{formatNumber(getWorkerReportNg(report))} NG</b></span>
                  <span className={`worker-home-status ${status.className}`}>{status.label}</span>
                  <ChevronRight className="worker-home-report-arrow" size={18} />
                </button>
              );
            }) : <div className="worker-home-empty"><History size={24} /><strong>Chưa có báo cáo</strong><span>Tạo báo cáo đầu tiên trong hôm nay.</span></div>}
          </div>
        </section>
      </div>
    </main>
  );
}
