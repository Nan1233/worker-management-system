import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";

type Density = "compact" | "normal" | "comfortable";
type Sidebar = "auto" | "full" | "mini";
type Preferences = { font: number; density: Density; sidebar: Sidebar };
const key = "ktc.display.v1";
const defaults: Preferences = { font: 13, density: "compact", sidebar: "auto" };
function read(): Preferences {
    try {
        const p = JSON.parse(localStorage.getItem(key) || "{}");
        return {
            font: Number.isInteger(p.font) && p.font >= 12 && p.font <= 18 ? p.font : defaults.font,
            density: ["compact", "normal", "comfortable"].includes(p.density) ? p.density : defaults.density,
            sidebar: ["auto", "full", "mini"].includes(p.sidebar) ? p.sidebar : defaults.sidebar,
        };
    } catch { return { ...defaults }; }
}
export function useDisplaySidebar() {
    const [collapsed, setCollapsed] = useState(() => read().sidebar === "mini");
    useEffect(() => {
        const sync = () => { const mode = read().sidebar; setCollapsed(mode === "mini"); };
        window.addEventListener("ktc-display-change", sync);
        return () => window.removeEventListener("ktc-display-change", sync);
    }, []);
    return [collapsed, setCollapsed] as const;
}
export default function DisplayPreferences() {
    const [prefs, setPrefs] = useState(read);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        const root = document.documentElement;
        root.style.setProperty("--ktc-font-size", prefs.font + "px");
        root.dataset.ktcDensity = prefs.density;
        try { localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* device storage unavailable */ }
        window.dispatchEvent(new Event("ktc-display-change"));
    }, [prefs]);
    return <div className="ktc-display-settings">
        <button type="button" className="ktc-display-trigger" aria-label="Tùy chỉnh giao diện" aria-expanded={open} onClick={() => setOpen(v => !v)}><Settings2 size={18}/></button>
        {open && <section className="ktc-display-panel" aria-label="Tùy chỉnh giao diện">
            <strong>Hiển thị</strong>
            <label>Cỡ chữ: {prefs.font}px<input type="range" min={12} max={18} step={1} value={prefs.font} onChange={e => setPrefs(p => ({ ...p, font: Number(e.target.value) }))}/></label>
            <label>Mật độ<select value={prefs.density} onChange={e => setPrefs(p => ({ ...p, density: e.target.value as Density }))}><option value="compact">Gọn</option><option value="normal">Tiêu chuẩn</option><option value="comfortable">Thoáng</option></select></label>
            <label>Sidebar<select value={prefs.sidebar} onChange={e => setPrefs(p => ({ ...p, sidebar: e.target.value as Sidebar }))}><option value="auto">Tự động</option><option value="full">Mở rộng</option><option value="mini">Thu gọn</option></select></label>
            <button type="button" className="ktc-ui-button" onClick={() => setPrefs({ ...defaults })}>Khôi phục mặc định</button>
            <button type="button" className="ktc-ui-button" onClick={() => setOpen(false)}>Đóng</button>
        </section>}
    </div>;
}
