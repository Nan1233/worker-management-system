import type { Dispatch, SetStateAction } from "react";
import type { FormState } from "../processPageConfig";
import { gcWorkerHours } from "../gcWorkerHours";

export default function GcWorkerHoursSection({form,setForm}: {form:FormState;setForm:Dispatch<SetStateAction<FormState>>}) {
    const hours = gcWorkerHours(form.gcWorkerTotalHours,form.gcWorkerDeductionHours);
    return <section className="worker-card" aria-label="Giờ công nhân Gia công">
        <h2 className="worker-card-title">Giờ công nhân (nhập một lần cho cả nhóm máy)</h2>
        <div className="worker-time-grid">
            <div className="worker-field-block"><label htmlFor="gc-worker-total-hours">Tổng giờ công (giờ)</label>
                <input id="gc-worker-total-hours" className="worker-text-input" type="number" min="0" max="12" step="0.0001" value={form.gcWorkerTotalHours ?? ""} onChange={e=>setForm(prev=>({...prev,gcWorkerTotalHours:e.target.value}))} /></div>
            <div className="worker-field-block"><label htmlFor="gc-worker-deduction-hours">Khấu trừ công nhân (giờ)</label>
                <input id="gc-worker-deduction-hours" className="worker-text-input" type="number" min="0" max="12" step="0.0001" value={form.gcWorkerDeductionHours ?? ""} onChange={e=>setForm(prev=>({...prev,gcWorkerDeductionHours:e.target.value}))} /></div>
            <div className="worker-field-block"><label htmlFor="gc-worker-net-hours">Giờ công thực tế</label>
                <output id="gc-worker-net-hours">{hours ? hours.net.toLocaleString("vi-VN",{maximumFractionDigits:4})+" giờ" : "Chưa xác định"}</output></div>
        </div>
        <p>Không cộng giờ máy vào giờ công. Nhập 0 nếu không có khấu trừ. Giờ vật lý của sự kiện máy do người có quyền quản lý event xác nhận.</p>
    </section>;
}
