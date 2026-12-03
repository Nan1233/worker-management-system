const db = require("../config/db");

async function normalizeTempChildRows(defects, deductions, processId) {
  const normalizedDefects = Array.isArray(defects) ? defects.map((item) => ({ ...item })) : [];
  const normalizedDeductions = Array.isArray(deductions) ? deductions.map((item) => ({ ...item })) : [];
  // Cloudflare's pre-submit master check runs before the regular create model.
  // Register named "other" categories here so they are not falsely rejected.
  await require("./customReportCategoryService").ensureCustomReportCategories({
    processId,
    defects: normalizedDefects,
    deductions: normalizedDeductions,
    query: queryMasterRows,
  });
  const pid = Number(processId);
  const defectIds = [...new Set(normalizedDefects.map((item) => Number(item?.defect_type_id)).filter((id) => Number.isInteger(id) && id > 0))];
  const defectNames = [...new Set(normalizedDefects.map((item) => String(item?.defect_name || "").trim()).filter(Boolean))];
  const deductionIds = [...new Set(normalizedDeductions.map((item) => Number(item?.deduction_type_id)).filter((id) => Number.isInteger(id) && id > 0))];
  const deductionNames = [...new Set(normalizedDeductions.map((item) => String(item?.deduction_name || "").trim()).filter(Boolean))];
  const [defectRows, deductionRows] = await Promise.all([
    queryMasterRows(`SELECT id, defect_code, defect_name FROM defect_types WHERE process_id=? AND status='active' AND (${defectIds.length ? `id IN (${defectIds.map(() => "?").join(",")})` : "1=0"}${defectNames.length ? ` OR defect_name IN (${defectNames.map(() => "?").join(",")})` : ""})`, [pid, ...defectIds, ...defectNames]),
    queryMasterRows(`SELECT id, deduction_name FROM deduction_types WHERE process_id=? AND status='active' AND (${deductionIds.length ? `id IN (${deductionIds.map(() => "?").join(",")})` : "1=0"}${deductionNames.length ? ` OR deduction_name IN (${deductionNames.map(() => "?").join(",")})` : ""})`, [pid, ...deductionIds, ...deductionNames])
  ]);
  const defectById = new Map((defectRows || []).map((row) => [Number(row.id), row]));
  const defectByName = new Map((defectRows || []).map((row) => [String(row.defect_name).trim(), row]));
  const deductionById = new Map((deductionRows || []).map((row) => [Number(row.id), row]));
  const deductionByName = new Map((deductionRows || []).map((row) => [String(row.deduction_name).trim(), row]));
  const unresolvedDefects = []; const unresolvedDeductions = [];
  for (const item of normalizedDefects) { const quantity = Number(item?.quantity || 0); if (!(quantity > 0)) continue; const row = defectById.get(Number(item?.defect_type_id)) || defectByName.get(String(item?.defect_name || "").trim()); if (!row) { unresolvedDefects.push(item); continue; } item.defect_type_id = Number(row.id); item.defect_name = String(row.defect_name || "").trim(); item.defect_code = String(row.defect_code || item.defect_code || "").trim(); }
  for (const item of normalizedDeductions) { const hours = Number(item?.hours || 0); if (!(hours > 0)) continue; const row = deductionById.get(Number(item?.deduction_type_id)) || deductionByName.get(String(item?.deduction_name || "").trim()); if (!row) { unresolvedDeductions.push(item); continue; } item.deduction_type_id = Number(row.id); item.deduction_name = String(row.deduction_name || "").trim(); }
  if (unresolvedDefects.length) { const error = new Error("Có loại lỗi NG không khớp danh mục công đoạn"); error.status = 422; error.code = "TEMP_DEFECT_MASTER_DATA_MISMATCH"; error.isPublic = true; error.details = unresolvedDefects; throw error; }
  if (unresolvedDeductions.length) { const error = new Error("Có loại thời gian trừ không khớp danh mục công đoạn"); error.status = 422; error.code = "TEMP_DEDUCTION_MASTER_DATA_MISMATCH"; error.isPublic = true; error.details = unresolvedDeductions; throw error; }
  return { defects: normalizedDefects, deductions: normalizedDeductions };
}
async function queryMasterRows(sql, params) { const [rows] = await db.promise().query(sql, params); return rows || []; }

module.exports = { normalizeTempChildRows };
