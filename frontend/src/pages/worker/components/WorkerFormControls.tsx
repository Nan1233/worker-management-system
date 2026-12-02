import type { ReactNode } from "react";

export function WorkerOptionDropdown({ className = "worker-dropdown-box", open, onToggle, controls, title, summary, arrow, children }: {
    className?: string; open: boolean; onToggle: () => void; controls?: string;
    title: ReactNode; summary: ReactNode; arrow?: string; children: () => ReactNode;
}) {
    return <div className={className}>
        <button type="button" className="worker-dropdown-title" onClick={onToggle} aria-expanded={open} aria-controls={controls}>
            <span className="worker-dropdown-title-main"><span>{title}</span><small>{summary}</small></span>
            <span aria-hidden="true">{arrow ?? (open ? "▲" : "▼")}</span>
        </button>
        {open && <div id={controls} className="worker-dropdown-options">{children()}</div>}
    </div>;
}

export function WorkerTimeInput({ machine = false, hours, minutes, minutesDisabled, onHoursChange, onMinutesChange }: {
    machine?: boolean; hours: string; minutes: string; minutesDisabled: boolean;
    onHoursChange: (value: string) => void; onMinutesChange: (value: string) => void;
}) {
    return <div className="worker-time-split worker-time-parts">
        <div className="worker-time-part"><span>Giờ</span><input data-machine-time-part={machine ? "hours" : undefined} data-worker-time-part={machine ? undefined : "actual-hours"} type="number" min="0" max="12" step="1" inputMode="numeric" value={hours} onChange={event => onHoursChange(event.target.value)} placeholder="0" /></div>
        <div className="worker-time-part"><span>Phút</span><input data-machine-time-part={machine ? "minutes" : undefined} data-worker-time-part={machine ? undefined : "actual-minutes"} type="number" min="0" max="59" step="1" inputMode="numeric" value={minutes} disabled={minutesDisabled} onChange={event => onMinutesChange(event.target.value)} placeholder="0" /></div>
    </div>;
}
