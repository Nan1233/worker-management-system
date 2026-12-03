import type { ProductionReport } from "../../types/production";
import { useMachineHourWarnings, machineHourWarningStyle } from "./reportMachineHoursLogic";
const formatHours = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
const machineKey = (value: unknown) => String(value ?? "").trim().toUpperCase();
export default function ReportMachineHours({report}: {report:ProductionReport}) {
    const warnings = useMachineHourWarnings(report);
    const lines = report.machine_lines || [];
    if(!lines.length) return <>{report.total_time ?? report.actual_time ?? "—"} giờ</>;
    return <>{lines.map((line,index)=>{
        const machine = machineKey(line.machine_code || line.machine_id);
        const warning = warnings[machine];
        return <span key={index} title={warning} style={{display:"block",...(warning?machineHourWarningStyle:{})}}>{machine || "—"}: {formatHours.format(Number(line.machine_time_hours ?? line.actual_time_hours ?? 0))} giờ</span>;
    })}</>;
}

