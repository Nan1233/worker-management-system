import { useEffect, useRef, useState } from "react";
import { getAccessToken } from "../../utils/authStorage";
import { RefreshCw } from "lucide-react";
import { createPortal } from "react-dom";
import { useToast } from "../feedback/toastContext";
import { exportSelectedApprovedExcel } from "../../services/productionService";
import "./ExcelWorkflowTools.css";

function isApprovedRoute(hash: string) {
    return /^#\/(manager|admin|lead)\/approved(?:\/|$)/.test(hash);
}

export default function ExcelWorkflowTools() {
    const { showToast } = useToast();
    const [hash, setHash] = useState(window.location.hash);
    const [target, setTarget] = useState<HTMLElement | null>(null);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const [yearResult, setYearResult] = useState<{date:string;root:string;months:DesktopExcelMonthResult[]} | null>(null);
    const failedMonths = yearResult?.months.filter(month => !month.success && !month.skipped).map(month => month.yearMonth) || [];
    const [outcome, setOutcome] = useState<"idle" | "running" | "success" | "error">("idle");
    const [processCode, setProcessCode] = useState("");
    const [scope, setScope] = useState<"month" | "year">("month");
    const supportsScopedExport = typeof window.ktcDesktop?.syncProcessExcel === "function";
    const desktop = Boolean(window.ktcDesktop?.isDesktop);

    useEffect(() => {
        const onHash = () => setHash(window.location.hash);
        window.addEventListener("hashchange", onHash);
        const timer = window.setInterval(onHash, 500);
        return () => {
            window.removeEventListener("hashchange", onHash);
            window.clearInterval(timer);
        };
    }, []);

    useEffect(() => {
        if (!desktop || !isApprovedRoute(hash)) {
            setTarget(null);
            return;
        }
        const findTarget = () => {
            const footer = document.querySelector<HTMLElement>(".pending-table-footer");
            setTarget(footer);
        };
        findTarget();
        const timer = window.setInterval(findTarget, 300);
        return () => window.clearInterval(timer);
    }, [desktop, hash]);

    if (!desktop || !isApprovedRoute(hash) || !target) return null;

    const updateApprovedExcel = async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setYearResult(null);
        setOutcome("running");
        try {
            const date = target.closest(".approved-review-screen")?.querySelector<HTMLInputElement>(".pending-date-filter input[type='date']")?.value;
            if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Hãy chọn ngày báo cáo để xác định kỳ Excel.");
            const result = await exportSelectedApprovedExcel(date, scope === "month" && supportsScopedExport && processCode ? [processCode] : undefined, scope);
            if (scope === "year" && Array.isArray(result.months)) {
                setYearResult({date,root:result.rootFolder || "",months:result.months});
                const failed = result.months.some(month => !month.success && !month.skipped);
                setOutcome(failed ? "error" : "success");
                showToast(failed ? "Xuất năm chưa hoàn tất. Xem kết quả từng tháng." : result.message || "Đã xử lý xuất năm.", failed ? "error" : "success");
            } else {
                showToast(result.message || "Đã cập nhật Excel báo cáo đã duyệt", "success");
                setOutcome("success");
            }
        } catch (error) {
            showToast(error instanceof Error ? error.message : "Không thể cập nhật Excel", "error");
            setOutcome("error");
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    const retryFailedMonths = async () => {
        if (busyRef.current || !yearResult || !failedMonths.length || !window.ktcDesktop?.retryYearExcel) return;
        const token = getAccessToken();
        if (!token) { showToast("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", "error"); return; }
        busyRef.current = true;
        setBusy(true);
        setOutcome("running");
        try {
            const result = await window.ktcDesktop.retryYearExcel(token, yearResult.date, failedMonths, yearResult.root);
            if (!Array.isArray(result.months)) throw new Error(result.message || "Không nhận được kết quả xuất lại.");
            const updates = new Map(result.months.map(month => [month.yearMonth, month]));
            const merged = yearResult.months.map(month => failedMonths.includes(month.yearMonth) ? updates.get(month.yearMonth) || month : month);
            setYearResult({...yearResult, months:merged});
            const failed = merged.some(month => !month.success && !month.skipped);
            setOutcome(failed ? "error" : "success");
            showToast(failed ? "Vẫn còn tháng xuất lỗi." : "Đã xử lý toàn bộ tháng lỗi.", failed ? "error" : "success");
        } catch (error) {
            setOutcome("error");
            showToast(error instanceof Error ? error.message : "Không thể xuất lại.", "error");
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    return createPortal(
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <select aria-label="Kỳ xuất Excel" disabled={busy} value={scope} onChange={event => { setScope(event.target.value === "year" ? "year" : "month"); setProcessCode(""); }}>
            <option value="month">Một tháng</option>
            <option value="year">Cả năm</option>
        </select>
        {supportsScopedExport && scope === "month" && <select aria-label="Công đoạn xuất Excel" disabled={busy} value={processCode} onChange={event => setProcessCode(event.target.value)}>
            <option value="">Toàn bộ công đoạn</option>
            {Object.entries({ GC: "Gia công", MAI: "Mài", DO: "Đo", K1: "Kiểm 1", K2: "Kiểm 2", CAN: "Cán", EP: "Ép", XLBV: "Xử lý bavia", SX3: "Sản xuất 3", CVK: "CVK" }).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>}
        <button type="button" className="ktc-excel-footer-action" onClick={updateApprovedExcel} disabled={busy} aria-label="Cập nhật Excel báo cáo đã duyệt" data-testid="approved-excel-update" data-export-state={outcome} aria-busy={busy}>
            <RefreshCw size={15} /> {busy ? "Đang cập nhật..." : "Cập nhật Excel"}
        </button>
        {yearResult && <section aria-live="polite" style={{flexBasis:"100%",whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>
            <strong>Kết quả xuất năm {yearResult.date.slice(0,4)} — {yearResult.months.length} tháng</strong>
            <div>Thành công: {yearResult.months.filter(month => month.success && !month.skipped).length} · Lỗi: {failedMonths.length} · Không có dữ liệu: {yearResult.months.filter(month => month.skipped).length}</div>
            {yearResult.months.map(month => <div key={month.yearMonth}>{month.yearMonth}: {month.skipped ? "Không có dữ liệu" : month.success ? "Thành công" : "Lỗi"}{month.code ? ` [${month.code}]` : ""}{month.message || month.error ? ` — ${month.message || month.error}` : ""}</div>)}
            {yearResult.root && <div>Thư mục: {yearResult.root}</div>}
            {failedMonths.length > 0 && <button type="button" disabled={busy || !yearResult.root || !window.ktcDesktop?.retryYearExcel} onClick={() => void retryFailedMonths()}>Xuất lại các tháng lỗi</button>}
        </section>}
        </div>,
        target
    );
}
