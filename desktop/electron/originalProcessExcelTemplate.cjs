const {savedMapping}=require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'xlbvSavedSummary.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'xlbvSavedSummary.cjs') : '../../shared/xlbvSavedSummary.cjs');
const {project}=require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'xlbvMappingCandidate.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'xlbvMappingCandidate.cjs') : '../../shared/xlbvMappingCandidate.cjs');
const {addXlbvSnapshotSheets}=require(typeof process.resourcesPath === 'string' && require('node:fs').existsSync(require('node:path').join(process.resourcesPath, 'shared', 'xlbvWorkbookSheets.cjs')) ? require('node:path').join(process.resourcesPath, 'shared', 'xlbvWorkbookSheets.cjs') : '../../shared/xlbvWorkbookSheets.cjs');
"use strict";
// KTC process-specific original workbook adapter. Never substitute a GC layout for another process.
const fs = require("fs");
const path = require("path");
// Reuse identical Intl options for each cell instead of allocating a formatter per value.
const widthDecimalFormatter = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const widthIntegerFormatter = new Intl.NumberFormat("en-US",{maximumFractionDigits:0});
const TEMPLATE_ROOT = process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, "templates"))
  ? path.join(process.resourcesPath, "templates")
  : path.resolve(__dirname, "../../backend/templates");
const FORMS = Object.freeze({
  MAI: { file:"01_MAU_MAI.xlsx", sheet:"MÀI", header:2, first:3, fields:{A:"stt",B:"workerCode",C:"workerName",D:"shift",E:"machine",H:"training",I:"workingTime",J:"actualTime",K:"deductionTime",AF:"product",AG:"standard",AH:"output",AI:"achievement",AK:"outputPerHour",AL:"ok",AM:"ng"}, deductions:["L","AE"], defects:["AN","AT"] },
  DO: { file:"02_MAU_DO.xlsx", sheet:"ĐO", header:2, first:3, fields:{A:"stt",B:"workerCode",C:"workerName",D:"shift",E:"machine",G:"training",H:"workingTime",I:"actualTime",J:"deductionTime",AB:"product",AC:"standard",AD:"output",AE:"achievement",AG:"outputPerHour",AH:"ok",AI:"ngRate",AJ:"ng"}, deductions:["K","AA"], defects:["AK","AO"] },
  K1: { file:"03_MAU_KIEM_1.xlsx", sheet:"KIỂM 1", header:4, first:5, fields:{A:"stt",B:"workerCode",C:"workerName",D:"product",F:"extra:press_date",G:"machine",H:"extra:press_box_shift",I:"deductionTime",J:"extra:deduction_work",K:"extra:late_early_hours",L:"extra:xlbv_deduction_worker",N:"actualTime",O:"expectedOutput",P:"output",Q:"achievement",S:"outputPerHour",T:"ok",U:"ng",V:"ngRate"}, defects:["W","BE"] },
  K2: { file:"04_MAU_KIEM_2.xlsx", sheet:"KIỂM 2", header:4, first:5, fields:{A:"stt",B:"workerCode",C:"workerName",D:"training",E:"deductionTime",F:"extra:k2_shortage_hours",V:"workingTime",W:"actualTime",X:"product",Y:"standard",Z:"output",AA:"achievement",AC:"outputPerHour",AD:"ok",AE:"ng",AF:"ngRate"}, deductions:["F","T"], deductionHeader:2, defects:["AG","CH"] },
  CAN: { file:"05_MAU_CAN.xlsx", sheet:"CÁN", header:2, first:3, fields:{A:"stt",B:"workerCode",C:"workerName",D:"shift",E:"machine",F:"actualTime",G:"product",H:"extra:material_code",I:"expectedOutput",J:"output",K:"achievement",M:"outputPerHour",N:"ngRate",O:"ng"}, defects:["P","S"] },
  EP: { file:"06_MAU_EP.xlsx", sheet:"ÉP", header:3, first:4, fields:{A:"stt",B:"workerCode",C:"workerName",D:"shift",E:"machine",F:"deductionTime",G:"actualTime",H:"product",I:"product",J:"standard",K:"output",L:"achievement",N:"outputPerHour",O:"ng",AF:"workingTime"}, deductions:["W","AE"], defects:["P","V"] },
  XLBV: { file:"07_MAU_XLBV.xlsx", sheet:"XLBV", header:4, first:5, fields:{A:"stt",B:"workerCode",C:"workerName",J:"ok",K:"actualTime",M:"product",O:"expectedOutput",P:"output",Q:"achievement",S:"outputPerHour",T:"ng",U:"ngRate"}, defects:["V","AI"] }
});
// Each process uses its own worksheet from the user-approved six-sheet workbook.
// Keep the original column positions, headings, styles and formulas.
const WORKBOOK1_FORMS = Object.freeze({
  GC: { file:"Workbook1.xlsx", sheet:"Gia công", header:3, first:5, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",E:"training",F:"machine",G:"shift",H:"workingTime",I:"actualTime",J:"deductionTime",AA:"product",AB:"standard",AC:"output",AD:"achievement",AE:"date",AF:"ok",AG:"ng",AH:"ngRate"}, deductions:["K","Z"], defects:["AI","AZ"] },
  MAI: { file:"Workbook1.xlsx", sheet:"Mài", header:1, first:3, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",E:"shift",F:"machine",I:"training",J:"workingTime",K:"actualTime",L:"deductionTime",AG:"product",AH:"standard",AI:"output",AJ:"achievement",AK:"date",AL:"outputPerHour",AM:"ok",AN:"ng",AO:"ngRate"}, deductions:["M","AF"], defects:["AP","AV"] },
  DO: { file:"Workbook1.xlsx", sheet:"Đo", header:1, first:3, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",E:"shift",F:"machine",H:"training",I:"workingTime",J:"actualTime",K:"deductionTime",AC:"product",AD:"standard",AE:"output",AF:"achievement",AG:"date",AH:"outputPerHour",AI:"ok",AJ:"ng",AK:"ngRate"}, deductions:["L","AB"], defects:["AL","AW"] },
  XLBV: { file:"Workbook1.xlsx", sheet:"XLBV", header:1, first:3, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",H:"deductionTime",J:"training",K:"ok",L:"shift",M:"actualTime",N:"product",P:"expectedOutput",Q:"output",R:"achievement",S:"date",T:"outputPerHour",U:"ng",V:"ngRate"}, defects:["W","AI"] },
  EP: { file:"Workbook1.xlsx", sheet:"Ép", header:1, first:3, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",E:"shift",F:"machine",G:"deductionTime",H:"actualTime",I:"product",J:"product",K:"standard",L:"output",M:"achievement",N:"date",O:"outputPerHour",P:"ng",AG:"workingTime",AH:"note"}, deductions:["X","AF"], defects:["Q","W"] },
  CAN: { file:"Workbook1.xlsx", sheet:"Cán", header:1, first:3, fields:{A:"stt",B:"entryDate",C:"workerCode",D:"workerName",E:"shift",F:"machine",G:"actualTime",H:"extra:material_code",I:"product",J:"expectedOutput",K:"output",L:"achievement",M:"date",N:"outputPerHour",O:"ng",P:"ngRate",AA:"workingTime"}, deductions:["U","Z"], defects:["Q","T"] }
});
const norm = (value) => String(value == null ? "" : value)
  .normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/Đ/g,"D")
  .toLowerCase().replace(/[^a-z0-9]/g,"");
const asNumeric = (value) => value == null || value === "" ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
const templateCellText = (cell) => {
  const value = cell?.value;
  if (value && typeof value === "object") return String(value.result ?? value.text ?? "").trim();
  return String(value ?? "").trim();
};
const toNumber = (column) => column.split("").reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
const templatePath = (code) => {
  const form = WORKBOOK1_FORMS[code] || FORMS[code];
  return form ? path.join(TEMPLATE_ROOT,form.file) : null;
};
// Apply the source workbook's conditional color rules only to actual
// report rows. Date separators and trailing blank template rows have no CF.
function boundWorkbook1ConditionalFormats(sheet, firstDataRow, dataRows) {
  const originals = Array.isArray(sheet.conditionalFormattings)
    ? sheet.conditionalFormattings.slice() : [];
  const byColumn = new Map();
  for (const entry of originals) {
    for (const segment of String(entry.ref || "").split(/\s+/)) {
      const match = /^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/.exec(segment);
      if (!match) continue;
      const [, beginCol, beginText, endCol = beginCol, endText = beginText] = match;
      if (beginCol !== endCol || Number(endText) < firstDataRow) continue;
      const previous = byColumn.get(beginCol);
      // Some company templates contain duplicated rules. Prefer the
      // complete palette rather than stacking conflicting duplicates.
      if (!previous || (entry.rules || []).length > previous.rules.length) {
        byColumn.set(beginCol, {
          startRow:Number(beginText),
          rules:entry.rules || []
        });
      }
    }
  }
  sheet.conditionalFormattings = [];
  const sorted = [...dataRows].sort((a,b) => a-b);
  const ranges = [];
  for (const row of sorted) {
    const current = ranges[ranges.length-1];
    if (current && current.end === row-1) current.end=row;
    else ranges.push({start:row,end:row});
  }
  for (const [column,original] of byColumn) {
    for (const range of ranges) {
      const rules = JSON.parse(JSON.stringify(original.rules));
      const offset = range.start-original.startRow;
      for (const rule of rules) {
        if (rule.type !== "expression" || !Array.isArray(rule.formulae)) continue;
        rule.formulae = rule.formulae.map(formula => String(formula).replace(
          /(?<![A-Z0-9_])([A-Z]{1,3})(\d+)(?![A-Z0-9_])/g,
          (match,col,number) => {
            const target=Number(number)+offset;
            return target>0 ? col+target : match;
          }
        ));
      }
      sheet.addConditionalFormatting({
        ref:column+range.start+":"+column+range.end,
        rules
      });
    }
  }
}
// Shared with Gia công's monthly report rules in monthlyWorkbookLocal.cjs.
// >= 100% / <= 1% green; 90-<100% / >1-3% yellow; other orange-red.
const KTC_RATE_COLORS = Object.freeze({
  good:"FFC6E0B4", warning:"FFFFE699", bad:"FFFF5252"
});
const workbook1RateFill = (field,value) => {
  const n=Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) return null;
  if (field === "achievement")
    return n >= 1 ? KTC_RATE_COLORS.good : n >= 0.9 ? KTC_RATE_COLORS.warning : KTC_RATE_COLORS.bad;
  if (field === "ngRate")
    return n <= 0.01 ? KTC_RATE_COLORS.good : n <= 0.03 ? KTC_RATE_COLORS.warning : KTC_RATE_COLORS.bad;
  return null;
};
const workbook1SolidFill = argb => ({
  type:"pattern", pattern:"solid", fgColor:{argb}
});
const defaultGridBorder = () => ({
  top:{style:"thin",color:{argb:"FF333333"}},
  bottom:{style:"thin",color:{argb:"FF333333"}},
  left:{style:"thin",color:{argb:"FF333333"}},
  right:{style:"thin",color:{argb:"FF333333"}}
});
const completeBorder = source => {
  const border=source ? JSON.parse(JSON.stringify(source)) : {};
  const fallback=defaultGridBorder();
  for (const edge of ["top","bottom","left","right"]) {
    if (!border[edge] || !border[edge].style) border[edge]=fallback[edge];
  }
  return border;
};
// Compile the static master-name mapping once per workbook, not per report.
// Preserve ambiguous-name rejection, alias precedence and null/zero semantics.
function compileMasterMatcher(types) {
  const index = new Map();
  for (const item of types) {
    const names = new Set([item.label, ...(item.aliases || [])]
      .map(String)
      .filter(a => !a.startsWith("id:") && !a.startsWith("code:"))
      .map(a => norm(a.replace(/^name:/,""))).filter(Boolean));
    for (const name of names) {
      if (index.has(name)) index.set(name, null);
      else index.set(name, [item.key, ...(item.aliases || [])]);
    }
  }
  const headers = new Map();
  return (header, values) => {
    if (!headers.has(header)) headers.set(header, index.get(norm(header)) || null);
    const keys = headers.get(header);
    if (!keys) return null;
    for (const key of keys) {
      const value = values.get(key);
      if (value !== undefined) return value ?? null;
    }
    return null;
  };
}
// FE and export receive the same per-process defect master data from the API.
// Resolve by stable ID/code first; names are only a fallback for legacy reports.
function masterAliases(item) {
  const keys=[];
  for(const value of [item?.defect_type_id,item?.type_id,item?.id]) {
    const n=Number(value);if(Number.isInteger(n)&&n>0)keys.push("id:"+n);
  }
  for(const value of [item?.defect_type_code,item?.defect_code,item?.type_code,item?.code]) {
    if(value!=null&&String(value).trim())keys.push("code:"+norm(value));
  }
  for(const value of [item?.defect_type_name,item?.defect_name,item?.type_name,item?.display_name,item?.label,item?.name]) {
    if(value!=null&&String(value).trim())keys.push("name:"+norm(value));
  }
  return [...new Set(keys)];
}
async function renderOriginalProcessTemplate({ExcelJS, code, processData, yearMonth, settings, helpers, onTemplateLoaded, xlbvOriginalLayout=false}) {
  let config = code==="XLBV" && xlbvOriginalLayout ? FORMS[code] : WORKBOOK1_FORMS[code] || FORMS[code];
  const workbook1 = Boolean(WORKBOOK1_FORMS[code]) && !(code==="XLBV" && xlbvOriginalLayout);
  if (!config) return null;
  const filename = path.join(TEMPLATE_ROOT, config.file);
  if (!fs.existsSync(filename)) {
    const error = new Error("Chưa cài mẫu Excel gốc cho "+code+": "+filename+". Chạy scripts/installProcessTemplates.cjs trước khi xuất.");
    error.code = "KTC_ORIGINAL_EXCEL_TEMPLATE_MISSING";
    throw error;
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filename);
  const sheet = workbook.getWorksheet(config.sheet);
  if (!sheet) throw new Error("Mẫu "+code+" thiếu sheet "+config.sheet);
  // Each exported process file contains only its own source worksheet.
  if (workbook1) {
    for (const other of [...workbook.worksheets]) {
      if (other.id !== sheet.id) workbook.removeWorksheet(other.id);
    }
    // Workbook1 DO Z1 is a deduction heading, not a calculation.
    // The original December DO header contract identifies it as kiểm kho.
    // Restore the label before detail mapping; never replace data-row formulas.
    if (code === "DO" && /#REF!|#NAME\?/i.test(String(sheet.getCell("Z1").formula || ""))) {
      sheet.getCell("Z1").value = "kiểm kho";
    }
    // Some supplied header labels are circular/linked formulas with a cached
    // string. Fix the heading as text so Excel recalculation cannot erase it.
    sheet.getRow(config.header).eachCell({ includeEmpty: false }, cell => {
      if (cell.value && typeof cell.value === "object" && typeof cell.value.result === "string" && !/^#(?:REF!|NAME\?)/i.test(cell.value.result)) {
        cell.value = cell.value.result;
      }
    });
  }
  if (typeof onTemplateLoaded === "function") {
    await onTemplateLoaded({ processCode: code, templatePath: filename, sheetName: sheet.name,
      reportCount: (processData?.reports || []).length, templateKind: workbook1 ? "workbook1-sheet" : "original-company" });
  }
  const sourceReports = processData?.reports ?? [];
  if (!Array.isArray(sourceReports)) throw new Error("Dữ liệu báo cáo "+code+" không phải danh sách.");
  const reports = helpers.sortReports(sourceReports);
  const xlbvInputs = code==="XLBV" && reports.some(savedMapping) ? workbook.addWorksheet("_KTC_XLBV_INPUTS",{state:"veryHidden"}) : null;
  if(xlbvInputs){xlbvInputs.getRow(1).values=["Classification","Eligible hours","Historical rate","Training factor","Max hours","Worker hours"];workbook.calcProperties.fullCalcOnLoad=true;}
  const hasExplicitK2 = code==="K2" && reports.some(report=>Object.prototype.hasOwnProperty.call(helpers.parseExtraData(report),"k2_shortage_hours"));
  // Excel has a hard worksheet row limit. Reserve one separator per report
  // as a conservative bound; fail before mutating report rows.
  if (config.first + reports.length * 2 > 1048576) {
    throw Object.assign(new Error("Dữ liệu vượt giới hạn dòng Excel của mẫu "+code), { code: "KTC_EXCEL_ROW_LIMIT" });
  }
  if(code==="K2" && !hasExplicitK2) config={...config,defects:["AG","CE"]};
  const deductionTypes = helpers.processDetailTypes(code,processData,"deductionTypes","deductions","deduction");
  const defectTypes = helpers.processDetailTypes(code,processData,"defectTypes","defects","defect");
  const matchDeduction = compileMasterMatcher(deductionTypes);
  const matchDefect = compileMasterMatcher(defectTypes);
  // The user-approved export rule applies to all company process forms that
  // contain BOTH gross/work hours and a duplicate actual-time column.
  // Never hide a literal K in other forms: e.g. K1 K is late/early hours.
  const workingTimeColumn = Object.entries(config.fields).find(([, key]) => key === "workingTime")?.[0] || null;
  const actualTimeColumn = Object.entries(config.fields).find(([, key]) => key === "actualTime")?.[0] || null;
  const outputColumn = Object.entries(config.fields).find(([, key]) => key === "output")?.[0] || null;
  const standardColumn = Object.entries(config.fields).find(([, key]) => key === "standard")?.[0] || null;
  const expectedOutputColumn = Object.entries(config.fields).find(([, key]) => key === "expectedOutput")?.[0] || null;
  const achievementColumn = Object.entries(config.fields).find(([, key]) => key === "achievement")?.[0] || null;
  const outputPerHourColumn = Object.entries(config.fields).find(([, key]) => key === "outputPerHour")?.[0] || null;
  const inspection = ['K1','K2'].includes(code);
  const workerHourlyPlan = ["CAN","EP"].includes(code);
  const unifiedTimeColumns = Boolean(workingTimeColumn && actualTimeColumn) && !inspection && !workerHourlyPlan;
  const mapping = [];
  const putMap = (letter,key) => mapping.push({index:toNumber(letter),key,header:templateCellText(sheet.getCell(config.header,toNumber(letter)))});
  Object.entries(config.fields).forEach(([c,k])=>putMap(c,k));
  const buildDetailColumns = (kind,range,headerRow) => {
    if (!range) return [];
    const list=[];
    for(let col=toNumber(range[0]);col<=toNumber(range[1]);col++){
      const header=templateCellText(sheet.getCell(headerRow||config.header,col));
      if(header)list.push({col,header,kind});
    }
    return list;
  };
  const detailCols=buildDetailColumns("deduction",config.deductions,config.deductionHeader);
  // Preserve every named NG category in the company's form, including zero-count types.
  // Resolve its display label from the FE/API master list, never from sample daily totals.
  const defectCols=buildDetailColumns("defect",config.defects);
  if(hasExplicitK2) {
    for(const [letter,header] of Object.entries({CE:"Tái đi CVN",CF:"THIẾU LIỆU",CG:"CHỜ XLBV",CH:"KQD"})) {
      const col=toNumber(letter), existing=defectCols.find(d=>d.col===col);
      if(existing) existing.header=header; else defectCols.push({col,header,kind:"defect"});
      sheet.getCell(config.header,col).value=header;
    }
  }
  // MAI's production form has exactly seven active NG types (AN:AT).
  // Historical/inactive API masters must not generate duplicate, unstyled columns.
  const maiDefectLabels=["KQD ĐẢO","Xô cs","PPCM Mất điện","Hàng rơi","K-coleet","Thiếu - lẫn cs CSH","Lỗi cao su"];
  if(code==="MAI" && !workbook1){
    for(let i=0;i<7;i++){
      const col=toNumber("AN")+i;
      sheet.getCell(config.header,col).value=maiDefectLabels[i];
      sheet.getColumn(col).hidden=false;
    }
  }
  const workbook1DefectPrefix = { GC:"CAT", MAI:"MAI_NG_", DO:"DO_NG_", XLBV:"XLBV", EP:"EP", CAN:"CAN" };
  const mappedDefects=[];
  for(const [defectIndex,d] of defectCols.entries()){
    const headerNorm=norm(d.header);
    // The company's workbook headers are descriptions, while the API sends
    // stable coded defects (MAI_NG_01, DO_NG_01, etc.). Match the exact
    // positional code first; a display-name match cannot resolve code-only
    // payloads and can leave genuine NG quantities blank.
    const expectedCode = workbook1
      ? norm(workbook1DefectPrefix[code] + String(d.col-toNumber(config.defects[0])+1).padStart(2,"0"))
      : "";
    const codedMatches = expectedCode ? defectTypes.filter(t=>
      [t.code,t.key,...(t.aliases||[])].some(v=> {
        const raw=String(v??"");
        return norm(raw.replace(/^code:/i,""))===expectedCode;
      })
    ) : [];
    const k2Fixed = hasExplicitK2 ? ({[toNumber("CE")]:"Tái đi CVN",[toNumber("CF")]:"THIẾU LIỆU",[toNumber("CG")]:"CHỜ XLBV",[toNumber("CH")]:"KQD"})[d.col] : null;
    const matches=k2Fixed ? defectTypes.filter(t=>[t.label,...(t.aliases||[])].some(v=>norm(String(v).replace(/^name:/,""))===norm(k2Fixed))) : codedMatches.length===1 ? codedMatches : workbook1
      ? defectTypes.filter(t=>[t.label,...(t.aliases||[])].some(v=>{
          const raw=String(v); const normalized=norm(raw.replace(/^(name:|code:)/,""));
          if(raw.startsWith("id:") || !normalized) return false;
          return normalized===headerNorm || (raw.startsWith("code:") && headerNorm.startsWith(normalized) && normalized.length>=4)
            || (raw.startsWith("name:") && headerNorm.endsWith(normalized) && normalized.length>=5);
        }))
      : code==="MAI"
        ? defectTypes.filter(t=>[t.key,...(t.aliases||[])].some(v=>norm(v).includes("maing"+String(defectIndex+1).padStart(3,"0")) || norm(v)===norm(maiDefectLabels[defectIndex])))
        : defectTypes.filter(t=>[t.label,...(t.aliases||[])].some(v=>{
            const raw=String(v);return !raw.startsWith("id:")&&!raw.startsWith("code:")&&norm(raw.replace(/^name:/,""))===headerNorm;
          }));
    if(matches.length===1){
      const type=matches[0];
      const label=workbook1 ? d.header : (code==="MAI"?maiDefectLabels[defectIndex]:String(type.label||d.header));
      if (!workbook1) sheet.getCell(config.header,d.col).value=label;
      mappedDefects.push({...d,type});
      mapping.push({index:d.col,key:"defect:"+type.key,header:label});
    }else{
      // Keep the source heading rather than silently assigning another NG code.
      mappedDefects.push(d);
    }
    sheet.getColumn(d.col).hidden=false;
  }
  // FE/API master list is authoritative; retain every configured NG even at zero.
  const usedDefectKeys=new Set(mappedDefects.filter(d=>d.type).map(d=>String(d.type.key)));
  const extraDefects=[];
  const lastDefectCol=config.defects?toNumber(config.defects[1]):0;
  const lastMappedCol=Math.max(...Object.keys(config.fields).map(toNumber),lastDefectCol);
  const originalColumnCount=sheet.columnCount;
  // New real NG categories belong immediately after the final mapped column,
  // not after hundreds of blank preformatted template columns.
  let nextDefectCol=lastMappedCol+1;
  for(const type of (code==="MAI" && !workbook1 ? [] : defectTypes)){
    const key=String(type.key);
    if(usedDefectKeys.has(key))continue;
    if(workbook1 && !reports.some(report => helpers.reportDetailItems(report,code,"defect").some(item => {
      const quantity = Number(item?.defect_quantity ?? item?.ng_quantity ?? item?.quantity ?? item?.qty ?? item?.value ?? 0);
      return quantity>0 && masterAliases(item).some(alias => [type.key,...(type.aliases||[])].includes(alias));
    }))) continue;
    usedDefectKeys.add(key);
    const label=String(type.label||key);
    const col=nextDefectCol++;
    sheet.getCell(config.header,col).value=label;
    sheet.getColumn(col).width=Math.max(12,Math.min(30,label.length+3));
    sheet.getColumn(col).hidden=false;
    extraDefects.push({col,header:label,type});
    mapping.push({index:col,key:"defect:"+key,header:label});
  }
  // Workbook1 MAI has fixed 20 deduction headers. Legacy approved rows can
  // carry a deduction type ID with no matching template header (e.g. id 115).
  // Keep those hours visible in a clearly named overflow column rather than
  // silently dropping them or guessing the wrong deduction category.
  const unmatchedMaiDeductionCol = (workbook1 && code === "MAI") || code === "K2" ? nextDefectCol : null;
  if (unmatchedMaiDeductionCol !== null) {
    const header = "Trừ giờ chưa ghép loại (giờ)";
    sheet.getCell(config.header, unmatchedMaiDeductionCol).value = header;
    sheet.getColumn(unmatchedMaiDeductionCol).width = 24;
    sheet.getColumn(unmatchedMaiDeductionCol).hidden = false;
  }
  // Hide obsolete right-hand daily OK/NG/% statistics and sample columns.
  // The original left-hand headings, their colors and date separator rows stay.
  if (!workbook1) {
    const activeDetailCols = new Set(extraDefects.map(item => item.col));
    if (unmatchedMaiDeductionCol !== null) activeDetailCols.add(unmatchedMaiDeductionCol);
    for(let col=lastMappedCol+1;col<=originalColumnCount;col++){
      sheet.getColumn(col).hidden=!activeDetailCols.has(col);
    }
  }
  const distinct = new Set();
  for (const field of mapping) {
    if (distinct.has(field.index)) throw new Error("Duplicate template column index "+code);
    distinct.add(field.index);
  }
  // A copied source template has 50 blank styled rows. Additional rows
  // are made with the same styles without altering source headers/column widths.
  // Use the same local date normalization as the established GC exporter.
  // Backend work_date can be a Date, ISO timestamp, or SQL date string.
  const dateOf=(report)=>{
    // Diagnostic only: log date values before normalization, without exposing worker details.
    if(String(report?.id)==="1170007"||String(report?.id)==="1050001"){
      const raw=report?.work_date;
      console.log("[KTC_EXCEL_DATE_DIAGNOSTIC]",JSON.stringify({
        processCode:code,reportId:report?.id,yearMonth,
        workDateValue:raw instanceof Date?raw.toISOString():raw??null,
        workDateType:raw instanceof Date?"Date":typeof raw,
        normalizedDate:helpers.dateKey(raw),
        dateFields:Object.keys(report||{}).filter(key=>/date|ngay/i.test(key))
      }));
    }
    // Export payloads may use snake_case or camelCase; only accept a date
    // within the requested month, never substitute the sync/creation date.
    const candidates=[report?.work_date,report?.workDate,report?.production_date,report?.productionDate,report?.report_date,report?.reportDate];
    for(const raw of candidates){
      const key=helpers.dateKey(raw);
      if(/^\d{4}-\d{2}-\d{2}$/.test(key)&&key.slice(0,7)===yearMonth)return key;
    }
    const fields=Object.keys(report||{}).filter(key=>/date|ngay/i.test(key)).join(",");
    throw new Error("Báo cáo "+code+" (id="+String(report?.id??"?")+") thiếu ngày sản xuất thuộc "+yearMonth+"; dateFields="+fields);
  };
  // Capture the company's actual formulas BEFORE clearing sample rows.
  // Only computed fields are reused; approved TiDB input cells remain DB values.
  const maiOriginalFormulas = {};
  if (workbook1 && code === "MAI") {
    for (const letter of ["AJ", "AL", "AO"]) {
      for (let sourceRow = config.first; sourceRow <= Math.min(sheet.rowCount, config.first + 30); sourceRow++) {
        const formula = sheet.getCell(letter + sourceRow).value?.formula;
        if (typeof formula === "string" && formula.trim()) {
          maiOriginalFormulas[letter] = { formula, sourceRow };
          break;
        }
      }
    }
  }
  // Capture an untouched template body style before inserting date separators.
  // Reuse the original cell formatting for every MAI data row, including rows
  // beyond the template's preformatted sample area.
  const originalBodyStyle={
    height:sheet.getRow(config.first).height,
    cells:Array.from({length:Math.max(sheet.columnCount,lastMappedCol)},(_,i)=>{
      const cell=sheet.getRow(config.first).getCell(i+1);
      // Capture effective colors separately: imported Excel cells may derive
      // their fills from row/column styles even when cell.style.fill is absent.
      return {
        style:cell.hasStyle?JSON.parse(JSON.stringify(cell.style)):null,
        fill:cell.fill?JSON.parse(JSON.stringify(cell.fill)):null
      };
    })
  };
  // Workbook1's pink separator is the sample row directly above the first
  // report row. Reuse that row rather than leaving its obsolete sample date
  // and creating an unstyled separator beneath it.
  const separatorTemplate = workbook1 ? sheet.getRow(config.first-1) : null;
  const separatorStyle = separatorTemplate ? {
    height: separatorTemplate.height,
    fill: separatorTemplate.getCell(1).fill
      ? JSON.parse(JSON.stringify(separatorTemplate.getCell(1).fill)) : null,
    cells: Array.from({length:sheet.columnCount},(_,i)=>{
      const cell=separatorTemplate.getCell(i+1);
      return cell.hasStyle ? JSON.parse(JSON.stringify(cell.style)) : null;
    })
  } : null;
  if (workbook1) sheet.getColumn(2).hidden = true; // Thời gian nộp báo cáo
  if (unifiedTimeColumns) {
    // Keep the mirrored actual-time values for compatibility with old
    // company formulas and the metadata column contract, but hide duplication.
    sheet.getColumn(actualTimeColumn).hidden = true;
  }
  // Clear old sample body cells, while preserving each company's formatting.
  const bodyEnd=sheet.rowCount;
  for(let r=workbook1 ? config.first-1 : config.first;r<=bodyEnd;r++){
    const row=sheet.getRow(r);
    row.eachCell({includeEmpty:false},cell=>{if(cell.type!==ExcelJS.ValueType.Merge)cell.value=null;});
  }
  // ExcelJS columnCount scans allocated rows; cache the known output width
  // before populating report rows to avoid repeated whole-sheet scans.
  const bodyColumnCount=Math.max(sheet.columnCount,lastMappedCol,...extraDefects.map(d=>d.col),unmatchedMaiDeductionCol||0);
  let rowIndex=workbook1 ? config.first-1 : config.first;
  const workbook1DataRows = [];
  const syncReportRows = [];
  const workbook1SeparatorRows = [];
  let currentDay=null;
  let dayStt=0;
  for (let index=0;index<reports.length;index++) {
    const report=reports[index];
    const day=dateOf(report);
    if(day!==currentDay){
      currentDay=day;dayStt=0;
      const separator=sheet.getRow(rowIndex++);
      if (workbook1) workbook1SeparatorRows.push(separator.number);
      if (separatorStyle) {
        separator.height=separatorStyle.height;
        separatorStyle.cells.forEach((style,index)=>{
          const cell = separator.getCell(index+1);
          if (style) cell.style=JSON.parse(JSON.stringify(style));
          // Source Workbook1 paints the entire date row pink. Applying only
          // per-cell styles lets previously styled data cells keep white fills
          // on later separators (e.g. the second MÀI day).
          if (separatorStyle.fill) {
            cell.style = {
              ...JSON.parse(JSON.stringify(cell.style || {})),
              fill: JSON.parse(JSON.stringify(separatorStyle.fill))
            };
          }
        });
      } else {
        separator.height=18;
      }
      const first=separator.getCell(1);
      first.value=day.slice(8,10)+"/"+day.slice(5,7)+"/"+day.slice(0,4);
      first.font={...(first.font||{}),bold:true};
      // The pink separator's fill comes from the workbook's source row,
      // never from a hard-coded color or a normal data row.
    }
    const targetRowIndex=rowIndex++;
    syncReportRows.push({ row: targetRowIndex, id: report.id });
    if (workbook1) workbook1DataRows.push(targetRowIndex);
    const baseStyle=sheet.getRow(config.first);
    const row=sheet.getRow(targetRowIndex);
    if (targetRowIndex>config.first+49) {
      row.height=baseStyle.height;
      for(let col=1;col<=bodyColumnCount;col++){
        const snapshot=originalBodyStyle.cells[col-1];
        // The following body-style pass replaces these styles in full.
        // Keep the seed fallback for cells not fully covered by that pass.
        if(col<=lastMappedCol && snapshot?.style) continue;
        const seed=baseStyle.getCell(col), cell=row.getCell(col);
        if(seed.hasStyle) cell.style=JSON.parse(JSON.stringify(seed.style));
      }
    }
    if(originalBodyStyle){
      row.height=originalBodyStyle.height;
      for(let col=1;col<=lastMappedCol;col++){
        const snapshot=originalBodyStyle.cells[col-1];
        if(snapshot?.style)row.getCell(col).style=JSON.parse(JSON.stringify(snapshot.style));
        if(snapshot?.fill)row.getCell(col).fill=JSON.parse(JSON.stringify(snapshot.fill));
      }
    }
    const snapshot=helpers.reportSnapshot(report,helpers.settingsForReport(report,settings,processData?.settingsByDate||{}));
    const extra=helpers.parseExtraData(report);
    const xlbvMapping=code==='XLBV'?savedMapping(report):null;
    const xlbvProjection=xlbvMapping?project(xlbvMapping,{maxReportHours:xlbvMapping.maxReportHours}):null;
    // K2 explicit shortage is optional for legacy exports. Never infer it from E.
    if(code==="K2" && Object.prototype.hasOwnProperty.call(extra,"k2_shortage_hours")){
      const shortage=extra.k2_shortage_hours;
      if(typeof shortage!=="number" || !Number.isFinite(shortage) || shortage<0 || shortage>12 ||
         Math.abs(Number(snapshot.workingTime)-shortage-Number(snapshot.actualTime))>.02)
        throw new Error("K2: thời gian thiếu sản lượng không khớp giờ thực tế");
      row.getCell("F").value=shortage;
    }
    // ExcelJS stores Date values as UTC serial dates. Construct at UTC
    // midnight, otherwise a +07 local midnight is displayed one day early.
    const [dayYear,dayMonth,dayNumber]=day.split("-").map(Number);
    const excelWorkDate=new Date(Date.UTC(dayYear,dayMonth-1,dayNumber));
    const values={...snapshot,stt:++dayStt, date:excelWorkDate,
      expectedOutput:asNumeric(snapshot.standard) !== null
        && asNumeric(snapshot.actualTime) !== null
        ? asNumeric(snapshot.standard) * asNumeric(snapshot.actualTime) : null};
    if(code==='XLBV'&&xlbvMapping){values.training=xlbvMapping.trainingFactor;values.expectedOutput=xlbvProjection.plannedOutput;values.achievement=xlbvProjection.achievement;}
    if (unifiedTimeColumns) {
      // Export presentation only: J=K in MAI, H=I in GC, I=J in DO,
      // V=W in K2, etc. Do not modify approved records in TiDB.
      values.actualTime = values.workingTime;
    }
    // Preserve the established GC work-type codes when the row represents
    // non-product work; never replace them with an invented product code.
    if (code === "GC") {
      const nonProduct = extra.non_product_work === true || extra.non_product_work === 1
        || String(extra.non_product_work || "").toLowerCase() === "true";
      if (nonProduct) {
        const raw = String(extra.work_type ?? extra.workType ?? report.work_type ?? "").trim().toUpperCase();
        const types = { TAIPP:"TPP", TPP:"TPP", XUATNHAP:"XN", XN:"XN", KTCD:"KTCD" };
        values.product = types[raw] || raw || null;
      }
    }
    for (const [col,key] of Object.entries(config.fields)) {
      const value=key.startsWith("extra:")?extra[key.slice(6)]:values[key];
      if(key==="training") row.getCell(toNumber(col)).numFmt="0%";
      if(value!==undefined && value!==null) {
        const cell=row.getCell(toNumber(col));
        cell.value=value instanceof Date ? value : (typeof value==="number" && !Number.isFinite(value) ? null:value);
        // reportSnapshot.training is already a 0..1 factor (100% = 1).
        // Format only; dividing again would incorrectly turn 100% into 1%.
        // Applies to every process template that maps a training column.
        if(key==="training") cell.numFmt="0%";
      }
    }
    // The approved DB standard is a per-hour rate. Excel's "Định mức"
    // column is the target for this report's hours, not the hourly rate.
    // Keep it editable as a native formula so recalculation follows edits.
    if(code==='K2' && Object.prototype.hasOwnProperty.call(extra,'k2_shortage_hours'))row.getCell('W').value={formula:'V'+row.number+'-F'+row.number,result:snapshot.actualTime};
    const visibleHoursColumn = inspection || workerHourlyPlan ? actualTimeColumn : (workingTimeColumn || actualTimeColumn);
    const visibleHours = asNumeric(unifiedTimeColumns ? values.workingTime : values.actualTime);
    const standardRate = asNumeric(snapshot.standard);
    const factor = inspection ? asNumeric(snapshot.training) : 1;
    const expectedQuantity = visibleHours !== null && visibleHours >= 0 && standardRate !== null && factor !== null
      ? visibleHours * standardRate * factor : null;
    const targetColumn = standardColumn || expectedOutputColumn;
    if (targetColumn && visibleHoursColumn) {
      const cell = row.getCell(toNumber(targetColumn));
      const r = row.number;
      if(code==='XLBV'){
        cell.value=null;
        if(xlbvMapping && xlbvInputs){
          xlbvInputs.getRow(r).values=[xlbvMapping.classification,xlbvMapping.eligibleHours,xlbvMapping.hourlyRate,xlbvMapping.trainingFactor,xlbvMapping.maxReportHours,xlbvMapping.workerHours];
          const ref=c=>"'_KTC_XLBV_INPUTS'!"+c+r;
          const training=(workbook1?'J':'I')+r;
          const eligible=workbook1?ref('B'):'L'+r;
          const hours=visibleHoursColumn+r;
          if(xlbvMapping.classification==='DIRECT')cell.value={formula:`IF(AND(${ref('A')}="DIRECT",ISNUMBER(${training}),${training}>=0,${training}<=1,ISNUMBER(${hours}),${hours}>=0,${hours}<=${ref('E')},ISNUMBER(${eligible}),${eligible}>=0,${eligible}<=${hours},ISNUMBER(${ref('C')}),${ref('C')}>=0),${training}*${eligible}*${ref('C')},"")`,result:xlbvProjection.plannedOutput??''};
        }
      }
      else if (standardRate !== null && factor !== null) {
        const trainingColumn = inspection ? Object.entries(config.fields).find(([,key])=>key==='training')?.[0] : null;
        const multiplier = inspection ? '*' + (trainingColumn ? trainingColumn+r : String(factor)) : '';
        cell.value = {
          formula: 'IFERROR(' + String(standardRate) + '*' + visibleHoursColumn + r + multiplier + ',"")',
          result: expectedQuantity ?? ''
        };
      } else {
        cell.value = null;
      }
      cell.numFmt = code === 'CAN' ? '#,##0.##' : '#,##0';
    }
    if (achievementColumn && outputColumn && targetColumn) {
      const cell = row.getCell(toNumber(achievementColumn));
      const r = row.number;
      const output = asNumeric(values.output);
      const ratio = expectedQuantity !== null && expectedQuantity > 0 && output !== null
        ? output / expectedQuantity : null;
      cell.value = code === 'XLBV' ? (xlbvMapping?.classification!=='DIRECT'?null:{formula:'IF(AND(ISNUMBER('+targetColumn+r+'),'+targetColumn+r+'>0,ISNUMBER('+outputColumn+r+'),'+outputColumn+r+'>=0,INT('+outputColumn+r+')='+outputColumn+r+'),'+outputColumn+r+'/'+targetColumn+r+',"")',result:xlbvProjection.achievement??''}) : {
        formula: 'IFERROR(IF(' + targetColumn + r + '>0,' +
          outputColumn + r + '/' + targetColumn + r + ',""),"")',
        result: ratio ?? ''
      };
      cell.numFmt = '0%';
    }
    // Every process with a productivity column uses its own visible hour
    // column, even when the original form has only one time column (K1/XLBV).
    if (visibleHoursColumn && outputColumn && outputPerHourColumn) {
      const time = asNumeric(unifiedTimeColumns ? values.workingTime : values.actualTime);
      const quantity = asNumeric(values.output);
      const preview = time !== null && time > 0 && quantity !== null
        ? quantity / time : "";
      const target = row.getCell(toNumber(outputPerHourColumn));
      const r = row.number;
      const formula = "IFERROR(IF(OR(" + visibleHoursColumn + r +
        "<=0," + outputColumn + r + "=\"\"),\"\"," +
        outputColumn + r + "/" + visibleHoursColumn + r + "),\"\")";
      target.value = { formula, result: preview };
      target.numFmt = code === "CAN" ? "#,##0.##" : "#,##0";
    }
    const deductionDetails=helpers.detailMap(helpers.reportDetailItems(report,code,"deduction"),"deduction");
    for(const d of detailCols){
      if(code==="K2" && d.col===6 && Object.prototype.hasOwnProperty.call(extra,"k2_shortage_hours")) continue;
      const value=matchDeduction(d.header,deductionDetails);
      if(value!==null)row.getCell(d.col).value=value;
    }
    if (unmatchedMaiDeductionCol !== null) {
      const sourceDeductionHours = helpers.reportDetailItems(report, code, "deduction")
        .reduce((sum, item) => {
          const n = Number(item?.deduction_hours ?? item?.duration_hours ?? item?.time_hours ?? item?.hours ?? item?.value);
          return sum + (Number.isFinite(n) && n > 0 ? n : 0);
        }, 0);
      const mappedDeductionHours = detailCols.reduce((sum, item) => {
        if(code==="K2" && item.col===6 && Object.prototype.hasOwnProperty.call(extra,"k2_shortage_hours")) return sum;
        const n = Number(row.getCell(item.col).value);
        return sum + (Number.isFinite(n) && n > 0 ? n : 0);
      }, 0);
      const missingHours = sourceDeductionHours - mappedDeductionHours;
      if (missingHours > 0.000001) {
        const cell = row.getCell(unmatchedMaiDeductionCol);
        cell.value = missingHours;
        cell.numFmt = "#,##0.00";
        cell.note = "Có khoản trừ giờ trong báo cáo đã duyệt chưa xác định được cột của mẫu công đoạn. Kiểm tra loại trừ trong dữ liệu nguồn; không tự gán sang loại khác.";
      } else if (missingHours < -0.000001) {
        // A source/detail mapping collision is an integrity problem, not an
        // opportunity to silently subtract reported hours from a category.
        throw new Error(code + " báo cáo " + (report.id ?? "?") +
          ": tổng giờ trừ chi tiết hiển thị lớn hơn dữ liệu nguồn; kiểm tra ánh xạ.");
      }
    }
    // The approved parent deduction snapshot can be zero for legacy rows even
    // when the stored deduction details are present. For Workbook1, reconcile
    // the exported total against the actual mapped detail cells (not raw
    // unrendered categories). Do not alter the approved time/productivity
    // snapshots or GC MACHINE's separate worker-credit accounting.
    const totalColumn=Object.entries(config.fields).find(([,field])=>field==="deductionTime")?.[0];
    if(workbook1 && totalColumn && code!=="GC") {
      const totalCell=row.getCell(toNumber(totalColumn));
      const originalTotal=Number(totalCell.value);
      const displayedDetail=detailCols.concat(unmatchedMaiDeductionCol !== null ? [{col: unmatchedMaiDeductionCol}] : []).reduce((sum,item)=>{
        const value=Number(row.getCell(item.col).value);
        return sum+(Number.isFinite(value)&&value>0?value:0);
      },0);
      if(displayedDetail>0 && (!Number.isFinite(originalTotal)||Math.abs(originalTotal)<0.000001)) {
        totalCell.value=displayedDetail;
      }
    }
    const defectDetails=helpers.detailMap(helpers.reportDetailItems(report,code,"defect"),"defect",code);
    for(const d of [...mappedDefects,...extraDefects]){
      const value=d.type ? [d.type.key,...(d.type.aliases||[])].map(key=>defectDetails.get(key)).find(v=>v!==undefined) ?? null : matchDefect(d.header,defectDetails);
      if(value!==null)row.getCell(d.col).value=value;
    }
    if(code==="K2" && Object.prototype.hasOwnProperty.call(extra,"k2_shortage_hours")) {
      const r=row.number;
      const overflow=unmatchedMaiDeductionCol===null ? "" : ","+row.getCell(unmatchedMaiDeductionCol).address;
      // Historical reports without detail retain their saved E; do not emit a formula whose recalculation would erase it.
      const displayedE=detailCols.filter(d=>d.col>=7 && d.col<=20).reduce((sum,d)=>sum+(Number(row.getCell(d.col).value)||0),0)+(unmatchedMaiDeductionCol===null?0:Number(row.getCell(unmatchedMaiDeductionCol).value)||0);
      if(Math.abs(displayedE-Number(snapshot.deductionTime))<=.000001) row.getCell("E").value={formula:"SUM(G"+r+":T"+r+overflow+")",result:displayedE};
      const included=[...mappedDefects,...extraDefects].filter(d=>d.col>toNumber("CH") && d.type && !["TÁI ĐI CVN","KQD"].includes(String(d.type.label||"").normalize("NFC").trim().toUpperCase())).map(d=>row.getCell(d.col).address);
      const displayedNg=[...Array.from({length:toNumber("CD")-toNumber("AG")+1},(_,i)=>row.getCell(toNumber("AG")+i)),row.getCell("CF"),row.getCell("CG"),...included.map(address=>sheet.getCell(address))].reduce((sum,cell)=>sum+(Number(cell.value)||0),0);
      if(Math.abs(displayedNg-Number(snapshot.countedNg))<=.000001) row.getCell("AE").value={formula:"SUM(AG"+r+":CD"+r+",CF"+r+":CG"+r+(included.length?","+included.join(","):"")+")",result:displayedNg};
      row.getCell("AD").value={formula:"Z"+r+"-AE"+r,result:snapshot.ok};
    }
  }
  if (workbook1) {
    // Date separators are copied from the pink sample row, but DATA rows
    // must always retain the individual column fills of the original body
    // (white / green / yellow / red / etc). Reapply from the immutable
    // source snapshot after building all rows so style sharing or repeated
    // separators cannot tint normal reports pink.
    for (const dataRowIndex of workbook1DataRows) {
      const row = sheet.getRow(dataRowIndex);
      for (let col = 1; col <= lastMappedCol; col++) {
        const original = originalBodyStyle.cells[col-1];
        const cell = row.getCell(col);
        // Replace the WHOLE style model with an independent copy. Assigning
        // cell.fill alone mutates a shared ExcelJS style and recolors adjacent
        // date/data rows on serialization.
        const independentStyle = original?.style
          ? JSON.parse(JSON.stringify(original.style)) : {};
        independentStyle.fill = original?.fill
          ? JSON.parse(JSON.stringify(original.fill))
          : { type:'pattern', pattern:'none' };
        cell.style = independentStyle;
        // Restore training percentage format after replacing the template style.
        if (Object.entries(config.fields).some(([letter, field]) => field === "training" && toNumber(letter) === col)) cell.numFmt = "0%";
      }
    }
    // Apply separator fills LAST. ExcelJS imported cells can share an
    // underlying style model; styling a later data row may otherwise clear
    // the earlier pink row (observed on day 2 in MÀI and ĐO).
    for (const separatorRowIndex of workbook1SeparatorRows) {
      const row = sheet.getRow(separatorRowIndex);
      for (let col = 1; col <= bodyColumnCount; col++) {
        const cell = row.getCell(col);
        const independentStyle = separatorStyle?.cells[col-1]
          ? JSON.parse(JSON.stringify(separatorStyle.cells[col-1])) : {};
        independentStyle.fill = separatorStyle?.fill
          ? JSON.parse(JSON.stringify(separatorStyle.fill))
          : { type:'pattern', pattern:'none' };
        cell.style = independentStyle;
      }
    }
  }
  if (workbook1) {
    // Blank formatted sample rows are not data. Remove them entirely, not just
    // their values, otherwise Excel/WPS shows a long empty bordered table.
    const lastDataRow = Math.max(config.header, rowIndex - 1);
    // ExcelJS.spliceRows(start, count) moves rows but does not reliably
    // reduce worksheet.rowCount when the template has pre-styled empty rows.
    // Those old row objects keep the exported dimension at row 115.
    // Remove the trailing row models themselves so Excel/WPS does not draw
    // a large empty bordered table after the final approved report.
    if (sheet.rowCount > lastDataRow) {
      sheet._rows.length = lastDataRow;
    }
    // Trim the source form's unused right-hand styled columns as well as its
    // unused bottom rows. Preserve any genuinely appended NG columns.
    const lastDataCol = Math.max(lastMappedCol,...extraDefects.map(d=>d.col),unmatchedMaiDeductionCol || 0);
    for (const row of sheet._rows) {
      if (row && row._cells && row._cells.length > lastDataCol) {
        row._cells.length=lastDataCol;
      }
    }
    if (sheet._columns && sheet._columns.length > lastDataCol) {
      sheet._columns.length=lastDataCol;
    }
    // Remove only merged blocks fully outside the retained table; they
    // otherwise expand the worksheet dimension back into blank columns.
    if (sheet._merges) for (const [key,range] of Object.entries(sheet._merges)) {
      if (range.left > lastDataCol) delete sheet._merges[key];
    }
    // Keep a complete four-sided grid through the last actual report. The
    // source form can omit edges on styled sample rows; writing only cell
    // values must never make adjacent report cells look borderless.
    for (const rowNumber of [...workbook1SeparatorRows,...workbook1DataRows]) {
      const row = sheet.getRow(rowNumber);
      const isDaySeparator = workbook1SeparatorRows.includes(rowNumber);
      for (let col=1;col<=lastDataCol;col++) {
        const cell=row.getCell(col);
        const sourceBorder=isDaySeparator
          ? separatorStyle?.cells[col-1]?.border
          : originalBodyStyle.cells[col-1]?.style?.border;
        cell.border=completeBorder(sourceBorder);
      }
    }
    // Percentage values stay numeric ratios, with Excel percentage display.
    // Use the configured field keys rather than column positions so that
    // %TT and %PP stay correct across all six different company layouts.
    const percentageColumns = Object.entries(config.fields)
      .filter(([,field]) => field === "achievement" || field === "ngRate")
      .map(([letter,field]) => ({col:toNumber(letter),field}));
    for (const rowNumber of workbook1DataRows) {
      const row = sheet.getRow(rowNumber);
      for (const {col,field} of percentageColumns) {
        const cell = row.getCell(col);
        cell.numFmt = "0%";
        const displayRatio = cell.value && typeof cell.value === "object"
          && Object.prototype.hasOwnProperty.call(cell.value, "result")
          ? cell.value.result : cell.value;
        const fillColor = workbook1RateFill(field,displayRatio);
        if (fillColor) {
          cell.fill = workbook1SolidFill(fillColor);
          cell.font = {...(cell.font || {}),bold:true,
            color:{argb:"FF1F2937"}};
        }
      }
    }
    // One font throughout the exported company form. Preserve each cell's
    // bold/italic/color properties; only standardize family and point size.
    for (let rowNumber = 1; rowNumber <= lastDataRow; rowNumber++) {
      const row = sheet.getRow(rowNumber);
      for (let col = 1; col <= lastDataCol; col++) {
        const cell = row.getCell(col);
        if (cell.type === ExcelJS.ValueType.Merge) continue;
        cell.font = {
          ...(cell.font ? JSON.parse(JSON.stringify(cell.font)) : {}),
          name: "Times New Roman",
          size: 12
        };
      }
    }
    // Auto-fit date-bearing columns for Times New Roman 12. ExcelJS does
    // not calculate font metrics, so reserve a safe width for dd/mm/yyyy
    // plus cell padding; never shrink a wider company-template column.
    // Column A contains the pink day separator date for all six forms.
    const dateColumns = new Set([1]);
    for (const [letter,field] of Object.entries(config.fields)) {
      if (field === "date" || field === "entryDate") dateColumns.add(toNumber(letter));
    }
    for (const col of dateColumns) {
      const column=sheet.getColumn(col);
      column.width=Math.max(Number(column.width)||0,16);
      if(col!==1) {
        for(const rowNumber of workbook1DataRows) {
          const cell=sheet.getRow(rowNumber).getCell(col);
          if(cell.value instanceof Date) cell.numFmt="dd/mm/yyyy";
        }
      }
    }
    // Time and deduction amounts use two decimals. Display at
    // most two decimals, without modifying underlying numeric precision.
    const timeColumns=new Set(Object.entries(config.fields)
      .filter(([,field])=>/(?:time|hours|minutes|duration)/i.test(field))
      .map(([letter])=>toNumber(letter)));
    if(config.deductions)
      for(let col=toNumber(config.deductions[0]);col<=toNumber(config.deductions[1]);col++)
        timeColumns.add(col);
    for(let col=1;col<=lastDataCol;col++){
      const heading=templateCellText(sheet.getCell(config.header,col));
      if(/(?:thời gian|thoi gian|giờ|phút|hours?|minutes?)/i.test(heading))
        timeColumns.add(col);
    }
    for(const rowNumber of workbook1DataRows)
      for(const col of timeColumns){
        const cell=sheet.getRow(rowNumber).getCell(col);
        if(typeof cell.value==="number" && Number.isFinite(cell.value))
          cell.numFmt='#,##0.00';
      }
    // Size columns from visible report values. ExcelJS has no font metrics;
    // widths include padding for Times New Roman 12 and percentage symbols.
    const visibleCellText = cell => {
      const v = cell.value;
      if (v == null) return "";
      if (v instanceof Date) return "00/00/0000";
      if (typeof v === "number") {
        if (cell.numFmt && cell.numFmt.includes("%"))
          return (v*100).toFixed(0)+"%";
        if (String(cell.numFmt||"").includes(".00"))
          return widthDecimalFormatter.format(v);
        return widthIntegerFormatter.format(v);
      }
      if (typeof v === "object") {
        if (v.result !== undefined && v.result !== null && v.result !== "") {
          const result=Number(v.result);
          if(Number.isFinite(result)){
            if(String(cell.numFmt||"").includes("%"))
              return (result*100).toFixed(0)+"%";
            if(String(cell.numFmt||"").includes(".00"))
              return widthDecimalFormatter.format(result);
            return widthIntegerFormatter.format(result);
          }
          return String(v.result);
        }
        return String(v.text ?? (Array.isArray(v.richText)
          ? v.richText.map(item=>item.text).join("") : ""));
      }
      return String(v);
    };
    for (let col=1;col<=lastDataCol;col++) {
      const column=sheet.getColumn(col);
      let longestData=0;
      let longestHeaderWord=0;
      for (let rowNumber=1;rowNumber<=lastDataRow;rowNumber++) {
        const cell=sheet.getRow(rowNumber).getCell(col);
        if (cell.type===ExcelJS.ValueType.Merge) continue;
        const content=visibleCellText(cell);
        if (!content) continue;
        if (rowNumber<=config.header) {
          for (const word of content.split(/\s+/))
            longestHeaderWord=Math.max(longestHeaderWord,word.length);
        } else {
          for (const line of content.split(/\n/))
            longestData=Math.max(longestData,line.length);
        }
      }
      const sourceWidth=Number(column.width)||0;
      // Time columns also need content-based sizing; source widths can clip 12.00.
      if (col>=8) {
        // H onward: preserve the company's width. Only enlarge when an
        // ACTUAL report value will be clipped. Ignore the pink day separator,
        // header text (which wraps), and blank styled cells.
        let longestActual=0;
        for (const rowNumber of workbook1DataRows) {
          const cell=sheet.getRow(rowNumber).getCell(col);
          if (cell.type===ExcelJS.ValueType.Merge)continue;
          for (const line of visibleCellText(cell).split(/\n/))
            longestActual=Math.max(longestActual,line.length);
        }
        const minimum=dateColumns.has(col)?16:0;
        const required=longestActual ? longestActual+3 : 0;
        if (required>sourceWidth || minimum>sourceWidth)
          column.width=Math.min(80,Math.ceil(Math.max(sourceWidth,required,minimum)));
      } else {
        // A-G: allow normal content-based fitting, including header words.
        const requested=Math.max(sourceWidth,longestData+4,
          Math.min(longestHeaderWord+4,36),dateColumns.has(col)?16:0,12);
        column.width=Math.min(80,Math.ceil(requested));
      }
    }
    // Every visible time/deduction cell must fit at least 12.00 plus padding,
    // even when this month's value is zero and the original source was narrow.
    for (const col of timeColumns) {
      const target=sheet.getColumn(col);
      if (!target.hidden) target.width=Math.max(Number(target.width)||0,12);
    }
    // Final formats MUST run after copying the original template's cell styles;
    // otherwise 100.00% and fractional quantities return on exported rows.
    // Only time/deduction columns show decimals; all quantities, rates and
    // percentages use zero decimal places (without rounding the stored value).
    const ratioKeys = new Set(["training","achievement","ngRate"]);
    const ratioCols = new Set(Object.entries(config.fields)
      .filter(([,field])=>ratioKeys.has(field)).map(([letter])=>toNumber(letter)));
    const nonNumericKeys = new Set(["workerCode","workerName","product","machine","shift","date","entryDate"]);
    const sourceMappedTimeCols = new Set(timeColumns);
    for (const rowNumber of workbook1DataRows) {
      const row=sheet.getRow(rowNumber);
      for(let col=1;col<=lastDataCol;col++) {
        const cell=row.getCell(col);
        const raw=cell.value;
        if (raw == null || raw instanceof Date) continue;
        const isNumeric=typeof raw==="number" ||
          (typeof raw==="object" && typeof raw.formula==="string");
        if (!isNumeric) continue;
        if (ratioCols.has(col)) cell.numFmt="0%";
        else if (sourceMappedTimeCols.has(col)) cell.numFmt="#,##0.00";
        else cell.numFmt=code==="CAN" && col!==1 ? "#,##0.##" : "#,##0";
      }
    }
    // Header alignment applies to every retained column and every header row.
    for (let rowNumber=1;rowNumber<=config.header;rowNumber++) {
      const row=sheet.getRow(rowNumber);
      let rowLines=1;
      for (let col=1;col<=lastDataCol;col++) {
        const cell=row.getCell(col);
        if (cell.type===ExcelJS.ValueType.Merge) continue;
        cell.alignment={
          ...(cell.alignment||{}),
          horizontal:"center",vertical:"middle",wrapText:true
        };
        const value=visibleCellText(cell);
        if (!value)continue;
        const width=Math.max(1,Number(sheet.getColumn(col).width)||12);
        const lines=value.split(/\n/).reduce((total,line)=>{
          const words=line.split(/\s+/).filter(Boolean);
          let used=0,count=1;
          for (const word of words) {
            if (used && used+word.length+1>width-3){count++;used=0;}
            used+=word.length+1;
          }
          return total+Math.max(1,count);
        },0);
        rowLines=Math.max(rowLines,lines);
      }
      row.height=Math.max(Number(row.height)||0,Math.min(240,rowLines*17+8));
    }
    // Preserve each sheet's original %TT/NG color logic, but constrain
    // it to actual report rows: no pink date rows and no 100+ empty rows.
    boundWorkbook1ConditionalFormats(sheet,config.first,workbook1DataRows);
    // Existing company-template conditional formats must not override the
    // shared Gia công percentage colors applied above.
    const fixedRateColumns=new Set(percentageColumns.map(item=>sheet.getColumn(item.col).letter));
    sheet.conditionalFormattings = (sheet.conditionalFormattings || [])
      .filter(rule=>!fixedRateColumns.has(String(rule.ref||"").split(/[0-9:]/)[0]));
    const lastDataColumn = sheet.getColumn(lastDataCol).letter;
    sheet.pageSetup.printArea = `A1:${lastDataColumn}${lastDataRow}`;
    sheet.autoFilter = undefined;
  }
  // Replace fixed October sample dates/month captions with the requested period.
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(yearMonth || ""))) {
    throw new Error("Kỳ báo cáo Excel không hợp lệ cho "+code+": "+yearMonth);
  }
  const [reportYear,reportMonth]=yearMonth.split("-").map(Number);
  if (!workbook1 && (code==="MAI" || code==="DO")) {
    const dateRow=sheet.getRow(1);
    dateRow.eachCell({includeEmpty:false},cell=>{
      if(typeof cell.value==="number" && cell.value>=46296 && cell.value<=46326) {
        const day=cell.value-46295;
        const candidate=new Date(reportYear,reportMonth-1,day);
        cell.value=(candidate.getMonth()===reportMonth-1) ? candidate : null;
      }
    });
  }
  if (!workbook1 && code==="EP") {
    sheet.getCell("A2").value=new Date(reportYear,reportMonth-1,1);
    sheet.getCell("M3").value=new Date(reportYear,reportMonth-1,1);
  }
  if(code==="K1" || (code==="XLBV" && !workbook1)) sheet.getCell("A1").value="THÁNG "+reportMonth+"/"+reportYear;
  // Remove fixed example totals and product codes left in extracted header-only samples.
  if(code==="CAN" && !workbook1) { sheet.getCell("U1").value=null; sheet.getCell("V1").value=null; }
  if(code==="K2") sheet.getRow(1).eachCell({includeEmpty:false},cell=>{
    if(typeof cell.value==="number") cell.value=null;
  });
  if(code==="K1") sheet.getRow(3).eachCell({includeEmpty:false},cell=>{
    if(typeof cell.value==="number") cell.value=null;
  });
  if (workbook1 && reports.length===0) {
    // A blank month still displays its month in the preserved pink sample row.
    sheet.getCell(config.first-1,1).value = new Date(Date.UTC(reportYear,reportMonth-1,1));
  }
  // Apply after template styles have been restored, otherwise the source
  // sample's numeric format overwrites the percentage display again.
  for (const [letter,field] of Object.entries(config.fields)) {
    if(field!=="training")continue;
    const col=toNumber(letter);
    const trainingRows=workbook1 ? workbook1DataRows
      : Array.from({length:reports.length},(_,i)=>config.first+i);
    for(const rowNumber of trainingRows){
      const cell=sheet.getRow(rowNumber).getCell(col);
      if(typeof cell.value==="number" && Number.isFinite(cell.value))
        cell.numFmt="0%";
    }
  }
  // K1/K2 and legacy non-Workbook1 forms use the same number/width policy.
  // Source styles can overwrite formats while cloning report rows.
  if (!workbook1) {
    const timeCols=new Set(Object.entries(config.fields)
      .filter(([,field])=>/(?:time|hours|minutes|duration)/i.test(field))
      .map(([letter])=>toNumber(letter)));
    if(config.deductions)for(let col=toNumber(config.deductions[0]);
        col<=toNumber(config.deductions[1]);col++)timeCols.add(col);
    const pctCols=new Set(Object.entries(config.fields)
      .filter(([,field])=>["training","achievement","ngRate"].includes(field))
      .map(([letter])=>toNumber(letter)));
    const firstRow=config.first, lastRow=config.first+reports.length-1;
    const maxCol=Math.min(sheet.columnCount,Math.max(lastMappedCol,lastDefectCol||0));
    for(let col=1;col<=maxCol;col++) {
      const column=sheet.getColumn(col);
      if(column.hidden)continue;
      let width=Number(column.width)||12;
      const header=templateCellText(sheet.getCell(config.header,col));
      for(const word of String(header).split(/\s+/))width=Math.max(width,Math.min(36,word.length+3));
      for(let r=firstRow;r<=lastRow;r++){
        const cell=sheet.getRow(r).getCell(col);
        const raw=cell.value;
        const formula=raw&&typeof raw==="object"&&typeof raw.formula==="string";
        if(typeof raw==="number"||formula){
          if(pctCols.has(col))cell.numFmt="0%";
          else if(timeCols.has(col))cell.numFmt="#,##0.00";
          else cell.numFmt="#,##0";
        }
        const v=formula?raw.result:raw;
        if(v==null||v==="")continue;
        let shown;
        if(v instanceof Date)shown="00/00/0000";
        else if(typeof v==="number"){
          if(pctCols.has(col))shown=String(Math.round(v*100))+"%";
          else if(timeCols.has(col))shown=widthDecimalFormatter.format(v);
          else shown=widthIntegerFormatter.format(v);
        }else if(typeof v==="object")continue;
        else shown=String(v);
        for(const part of shown.split(/\n/))width=Math.max(width,part.length+3);
      }
      column.width=Math.min(80,Math.ceil(width));
    }
  }
  // Apply semantic formats to every managed report cell, even unavailable
  // values. Do this after ALL style restoration and width/layout passes.
  // Null is still null; formatting must not invent a numeric snapshot.
  const finalRatioKeys=new Set(["training","achievement","ngRate"]);
  const finalQuantityKeys=new Set(["stt","standard","expectedOutput","enteredOutput","output","outputPerHour","ok","ng","countedNg"]);
  for(const entry of syncReportRows){
    const row=sheet.getRow(entry.row);
    for(const [letter,key] of Object.entries(config.fields)){
      const cell=row.getCell(toNumber(letter));
      if(finalRatioKeys.has(key))cell.numFmt="0%";
      else if(finalQuantityKeys.has(key))cell.numFmt=code==="CAN"&&key!=="stt"?"#,##0.##":"#,##0";
      else if(/(?:time|hours|minutes|duration)/i.test(key)&&key!=="entryDate")cell.numFmt="#,##0.00";
    }
    if(config.deductions)for(let col=toNumber(config.deductions[0]);col<=toNumber(config.deductions[1]);col++){
      // Explicit mapped fields take precedence over overlapping detail ranges.
      if(!Object.keys(config.fields).some(letter=>toNumber(letter)===col))row.getCell(col).numFmt="#,##0.00";
    }
    if(config.defects)for(let col=toNumber(config.defects[0]);col<=toNumber(config.defects[1]);col++){
      if(!Object.keys(config.fields).some(letter=>toNumber(letter)===col))row.getCell(col).numFmt=code==="CAN"?"#,##0.##":"#,##0";
    }
  }
  // Append sync identity only after all layout/print-area calculations.
  // Never insert a column into the user-approved visible template.
  // CAN/XLBV approved templates have no note column. Append a permitted note
  // field after the original layout, without shifting any existing columns.
  if (["CAN","XLBV"].includes(code) && !mapping.some(field => field.key === "note")) {
    const noteColumn = Math.max(sheet.columnCount, ...mapping.map(field => field.index)) + 1;
    if (noteColumn >= 16384) throw new Error("Không còn cột Excel để lưu ghi chú và ID đồng bộ");
    sheet.getCell(config.header, noteColumn).value = "Ghi chú";
    sheet.getColumn(noteColumn).width = 32;
    const byId = new Map(reports.map(report => [Number(report.id), report]));
    for (const entry of syncReportRows) {
      sheet.getCell(entry.row, noteColumn).value = String(byId.get(Number(entry.id))?.note ?? "");
    }
    mapping.push({ index: noteColumn, key: "note", header: "Ghi chú" });
  }
  const syncIdColumn = Math.max(sheet.columnCount, ...mapping.map(field => field.index)) + 1;
  if (syncIdColumn > 16384) throw new Error("Không còn cột Excel để lưu ID đồng bộ");
  sheet.getCell(config.header, syncIdColumn).value = "_KTC_REPORT_ID";
  sheet.getColumn(syncIdColumn).hidden = true;
  for (const entry of syncReportRows) {
    const id = Number(entry.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("ID báo cáo không hợp lệ khi xuất Excel");
    sheet.getCell(entry.row, syncIdColumn).value = id;
  }
  mapping.push({ index: syncIdColumn, key: "id", header: "_KTC_REPORT_ID" });

  // Keep the company template print header/footer untouched. Some source sheets
  // have headerFooter=null, so assigning oddHeader would crash the export.
  // Freeze through the employee name column in the actual template layout.
  const workerNameColumn = mapping.find(field => field.key === "workerName")?.index;
  sheet.views=[{state:"frozen",ySplit:config.header,xSplit:Number.isSafeInteger(workerNameColumn) && workerNameColumn > 0 ? workerNameColumn : 3,showGridLines:false}];
  if(code==="XLBV"&&!workbook1){
    sheet.getColumn("I").hidden=false;
    sheet.getRow(config.header).getCell("I").value="% học việc";
    sheet.getRow(config.header).getCell("L").value="Giờ trực tiếp KH";
    sheet.getColumn("I").width=Math.max(13,sheet.getColumn("I").width||0);
    sheet.getColumn("L").width=Math.max(20,sheet.getColumn("L").width||0);
    const byId=new Map(reports.map(report=>[String(report.id),report]));
    for(const entry of syncReportRows){
      const m=savedMapping(byId.get(String(entry.id)));
      const row=sheet.getRow(entry.row);
      row.getCell("I").value=m?.trainingFactor??null;row.getCell("I").numFmt="0%";
      row.getCell("L").value=m?.eligibleHours??null;row.getCell("L").numFmt="#,##0.00";
    }
  }
  if(xlbvInputs){
    addXlbvSnapshotSheets(workbook,reports,yearMonth,{hidden:true,visibleScore:true,sourceSheet:sheet,sourceRows:syncReportRows,trainingColumn:workbook1?'J':'I',eligibleColumn:workbook1?null:'L',hoursColumn:actualTimeColumn,outputColumn});
  }
  workbook.creator="KTC Production Control";
  workbook.modified=new Date();
  return {workbook,sheet,result:{processCode:code,reportCount:reports.length,templateKind:"original-company",templatePath:filename},mapping,maiOriginalFormulas};
}
module.exports={FORMS,WORKBOOK1_FORMS,TEMPLATE_ROOT,templatePath,renderOriginalProcessTemplate};
