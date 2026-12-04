import { useEffect, useState } from "react";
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
        if (busy) return;
        setBusy(true);
        setOutcome("running");
        try {
            const date = target.closest(".approved-review-screen")?.querySelector<HTMLInputElement>(".pending-date-filter input[type='date']")?.value;
            if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Hãy chọn ngày báo cáo để xác định kỳ Excel.");
            const result = await exportSelectedApprovedExcel(date, scope === "month" && supportsScopedExport && processCode ? [processCode] : undefined, scope);
            showToast(result.message || "Đã cập nhật Excel báo cáo đã duyệt", "success");
            setOutcome("success");
        } catch (error) {
            showToast(error instanceof Error ? error.message : "Không thể cập nhật Excel", "error");
            setOutcome("error");
        } finally {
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
        </div>,
        target
    );
}
