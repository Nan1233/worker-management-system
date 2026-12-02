import type { ProductionReport } from "../../types/production";
import "./ReportMachineHours.css";

type MachineLine = NonNullable<ProductionReport["machine_lines"]>[number];

const formatHours = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

export default function ReportMachineHours({ lines }: { lines?: MachineLine[] }) {
    if (!Array.isArray(lines)) return null;
    const hoursByMachine = new Map<string, number>();
    for (const line of lines) {
        const machine = String(line.machine_code || line.machine_id || "").trim().toUpperCase();
        const value = line.machine_time_hours ?? line.actual_time_hours;
        if (!machine || value == null || String(value).trim() === "") continue;
        const hours = Number(value);
        if (!Number.isFinite(hours) || hours < 0) continue;
        hoursByMachine.set(machine, (hoursByMachine.get(machine) ?? 0) + hours);
    }

    if (hoursByMachine.size < 2) return null;
    const machines = [...hoursByMachine].map(([machine, hours]) => ({
        machine,
        hundredths: Math.round(hours * 100),
    }));
    const highest = Math.max(...machines.map(({ hundredths }) => hundredths));

    return (
        <section className="report-machine-hours">
            <h3>Giờ chạy máy trong ca</h3>
            <p>Mốc cao nhất của công nhân trong báo cáo này: <strong>{formatHours.format(highest / 100)} giờ</strong></p>
            <table>
                <thead><tr><th scope="col">Máy</th><th scope="col">Giờ chạy</th><th scope="col">So với mốc</th></tr></thead>
                <tbody>
                    {machines.map(({ machine, hundredths }) => {
                        const difference = highest - hundredths;
                        const shorter = difference > 0;
                        return (
                            <tr key={machine} className={shorter ? "report-machine-hours-shorter" : undefined}>
                                <th scope="row">{machine}</th>
                                <td>{formatHours.format(hundredths / 100)} giờ</td>
                                <td>{shorter ? `Thấp hơn ${formatHours.format(difference / 100)} giờ` : "Bằng mốc"}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </section>
    );
}
