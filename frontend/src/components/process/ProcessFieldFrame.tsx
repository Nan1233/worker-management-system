import type { ReactNode } from "react";

export default function ProcessFieldFrame({ label, htmlFor, required = false, children }: {
    label: string;
    htmlFor?: string;
    required?: boolean;
    children: ReactNode;
}) {
    return <div className="input-group">
        <label htmlFor={htmlFor}>{label}{required && <span className="required">*</span>}</label>
        {children}
    </div>;
}
