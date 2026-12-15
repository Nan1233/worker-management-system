import type { ReactNode } from "react";
import type { MachineLineState } from "../processPageConfig";

export default function MachineReportCard({ line, index, children }: {
    line: MachineLineState; index: number; children: ReactNode;
}) {
    return <article className="machine-line" data-machine-line-id={line.id}><div className="machine-card-header"><div className="machine-card-title-wrap"><span className="machine-card-number">{index + 1}</span><div><strong>Máy {index + 1}</strong><span>{line.machineCode || "Chưa chọn máy"}</span></div></div><span className="machine-card-badge">{line.productCode || "Chưa chọn SP"}</span></div>{children}</article>;
}
