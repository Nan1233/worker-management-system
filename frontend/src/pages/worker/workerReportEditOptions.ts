const s = (v: unknown) => String(v ?? "");

export function getStoredReportDeductions(report: any) {
    const parent = Array.isArray(report?.deductions) ? report.deductions : Array.isArray(report?.deduction_items) ? report.deduction_items : [];
    if (parent.length) return parent;
    // Older machine reports may store the original deductions only on machine lines.
    const lines = Array.isArray(report?.machine_lines) ? report.machine_lines : Array.isArray(report?.machineLines) ? report.machineLines : [];
    if (lines.length !== 1) return parent;
    const line = lines[0];
    const raw = line?.deductions_json ?? line?.deductions;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === "string") {
      try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed; } catch { /* invalid legacy JSON: fail closed on save */ }
    }
    return parent;
}

export function mergeEditNgOptions(activeNgOptions: readonly any[], sourceDefects: readonly any[], gc = false) {
    const result = [...activeNgOptions] as any[];
    const seen = new Set(result.map((x: any) => String(x.key || x.code || x.label).toUpperCase()));
    sourceDefects.forEach((d: any, index: number) => {
      if (/^CUSTOM_NG_/i.test(s(d.defect_code))) return;
      const code = s(d.defect_code).trim();
      const label = s(d.defect_name || d.defect_label || code || `Lỗi ${index + 1}`).trim();
      if (gc && result.some(o => Number(d.defect_type_id) > 0 ? Number(o.id) === Number(d.defect_type_id) : code && s(o.code).toUpperCase() === code.toUpperCase())) return;
      const key = gc && Number(d.defect_type_id) > 0 ? `legacy_ng_id_${d.defect_type_id}` : code ? `legacy_ng_${code.toUpperCase()}` : `legacy_ng_${label.toUpperCase().replace(/\W+/g, "_")}`;
      if (!seen.has(key.toUpperCase())) {
        result.push({ key, id: d.defect_type_id, code: code || key, label: gc ? label : code ? `${code} — ${label}` : label });
        seen.add(key.toUpperCase());
      }
    });
    return result;
}

export function mergeEditDeductionOptions(activeDeductionOptions: readonly any[], sourceDeductions: readonly any[]) {
    const result = [...activeDeductionOptions] as any[];
    const normalizeLabel = (value: unknown) => s(value).trim().normalize("NFD")
      .replace(/[\\u0300-\\u036f]/g, "").replace(/đ/gi, "d")
      .toLowerCase().replace(/[^a-z0-9]/g, "");
    const seenLabels = new Set(result.map((option: any) => normalizeLabel(option.label)));
    sourceDeductions.forEach((d: any, index: number) => {
      if (/^CUSTOM_DED_/i.test(s(d.deduction_code))) return;
      const code = s(d.deduction_code).trim();
      const label = s(d.deduction_name || d.deduction_label || code || `Trừ giờ ${index + 1}`).trim();
      const normalized = normalizeLabel(label);
      if (seenLabels.has(normalized)) return;
      const key = code ? `legacy_deduction_${code.toUpperCase()}` : `legacy_deduction_${normalized || index}`;
      result.push({ key, id: d.deduction_type_id, code: code || key, label });
      seenLabels.add(normalized);
    });
    return result;
}

export function mergeEditMachineOptions(machineOptions: readonly any[], sourceLines: readonly any[], report: any) {
    const result = [...machineOptions] as any[];
    const seen = new Set(result.map((m: any) => s(m.machine_code).trim().toUpperCase()));
    const add = (code: unknown, machineId?: unknown) => {
      const value = s(code).trim();
      if (!value || seen.has(value.toUpperCase())) return;
      result.push({ id: Number(machineId) || -(result.length + 1), machine_code: value, machine_name: value });
      seen.add(value.toUpperCase());
    };
    sourceLines.forEach((line: any) => add(line.machine_code, line.machine_id));
    s(report?.machine_no).split(",").forEach((value) => add(value));
    return result;
}

export function mergeEditProductOptions(productOptions: readonly any[], sourceLines: readonly any[], report: any) {
    const result = [...productOptions] as any[];
    const seen = new Set(result.map((p: any) => s(p.product_code).trim().toUpperCase()));
    const add = (code: unknown) => {
      const value = s(code).trim();
      if (!value || seen.has(value.toUpperCase())) return;
      result.push({ id: -(result.length + 1), product_code: value, product_name: value, standard_output: Number(report?.standard_output || 0) });
      seen.add(value.toUpperCase());
    };
    sourceLines.forEach((line: any) => add(line.product_code));
    s(report?.product_name).split(",").forEach(add);
    return result;
}

