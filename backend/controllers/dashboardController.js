const {buildGcMonthlyScoreSummaries,buildGcMachineMonthlySummaries}=require('../services/gcMonthlyScoreSummary');
const {summarizeSaved}=require("../../shared/xlbvSavedSummary.cjs");
const db = require("../config/db");
const { TtlCache } = require("../utils/cache");
const { MAX_PRODUCTS, buildProductPage } = require("../services/dashboardProductSnapshot");

const dashboardCache = new TtlCache({ maxEntries: 250 });
const DASHBOARD_CACHE_TTL_MS = Number(process.env.DASHBOARD_CACHE_TTL_MS || 15_000);
const isIsoDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
};
function getScopeSql(user, alias = "r") { const clauses=[],params=[]; if(user.role!=="admin"){clauses.push(`AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.manager_id = ? AND mp.process_id = ${alias}.process_id)`);params.push(user.id);} if(user.__dashboardProcessId){clauses.push(`AND ${alias}.process_id = ?`);params.push(user.__dashboardProcessId);} return {clause:clauses.join(" "),params}; }
function getAssignmentScope(user, processColumn) {
  return user.role === "admin"
    ? {clause:"",params:[]}
    : {clause:`AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.manager_id=? AND mp.process_id=${processColumn})`,params:[user.id]};
}
function getMachineQueryScope(user, alias, selectedProcessId) {
  const assignment = getAssignmentScope(user, `${alias}.process_id`);
  return {
    clause: `${assignment.clause} ${selectedProcessId===null?"":`AND ${alias}.process_id=?`}`,
    params: [...assignment.params,...(selectedProcessId===null?[]:[selectedProcessId])]
  };
}
function mapNumber(value) { return Number(value || 0); }
function nullableNumber(value) { if (value == null || String(value).trim() === "") return null; const n=Number(value); return Number.isFinite(n) ? n : null; }
let cacheGeneration = 0;
exports.clearDashboardCache = () => { cacheGeneration++; dashboardCache.clear(); };
function queryProducts(scope,from,to,productLimit,productOffset) {
  return db.promise().query(`SELECT TRIM(CASE WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) THEN r.product_name ELSE ml.product_code END) AS product_code,COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) OR (r.process_id IN (7,8,60002,60003) AND (r.standard_output IS NULL OR r.actual_time IS NULL OR r.standard_output<0 OR r.actual_time<0)) THEN 1 END) AS unknown_worker_plan_count,CASE WHEN (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.actual_output IS NULL OR r.actual_output<0 OR (r.process_id IN (7,60003) AND r.actual_output<>FLOOR(r.actual_output)) OR (r.process_id IN (8,60002) AND r.actual_output<>ROUND(r.actual_output,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.actual_output IS NULL OR r.actual_output<0 OR r.actual_output<>FLOOR(r.actual_output)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) THEN r.actual_output ELSE ml.counted_output END),0) END AS quantity,CASE WHEN (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.standard_output IS NULL OR r.actual_time IS NULL OR r.standard_output<0 OR r.actual_time<0) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN r.process_id IN (7,8,60002,60003) THEN r.standard_output*r.actual_time ELSE ml.maximum_output END),0) END AS planned_quantity,CASE WHEN (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR (r.process_id IN (7,60003) AND r.tt_ok<>FLOOR(r.tt_ok)) OR (r.process_id IN (8,60002) AND r.tt_ok<>ROUND(r.tt_ok,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR r.tt_ok<>FLOOR(r.tt_ok)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) THEN r.tt_ok ELSE ml.ok_quantity END),0) END AS ok,CASE WHEN (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR (r.process_id IN (7,60003) AND r.tt_ng<>FLOOR(r.tt_ng)) OR (r.process_id IN (8,60002) AND r.tt_ng<>ROUND(r.tt_ng,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR r.tt_ng<>FLOOR(r.tt_ng)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) THEN r.tt_ng ELSE ml.ng_quantity END),0) END AS ng,COUNT(DISTINCT r.id) AS report_count FROM production_reports r LEFT JOIN production_report_machine_lines ml ON r.id=ml.report_id AND NOT (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) AND NULLIF(TRIM(CASE WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) THEN r.product_name ELSE ml.product_code END),'') IS NOT NULL ${scope.clause} GROUP BY 1 ORDER BY quantity DESC,product_code ASC LIMIT ? OFFSET ?`,[from,to,...scope.params,productLimit,productOffset]);
}
function mapProductRows(rows) {
  return rows.map(r=>({product_code:String(r.product_code||"").trim(),quantity:nullableNumber(r.quantity),planned_quantity:mapNumber(r.unknown_worker_plan_count)>0?null:nullableNumber(r.planned_quantity),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng),report_count:mapNumber(r.report_count)}));
}
exports.getSummary = async (req, res, next) => {
  try {
  const generation = cacheGeneration;
  const from=String(req.query.from||""),to=String(req.query.to||""),selectedProcessId=req.query.process_id==null||req.query.process_id===""?null:Number(req.query.process_id); if(!isIsoDate(from)||!isIsoDate(to)||from>to)return res.status(400).json({success:false,message:"Khoảng thời gian không hợp lệ"}); if(selectedProcessId!==null&&(!Number.isSafeInteger(selectedProcessId)||selectedProcessId<=0))return res.status(400).json({success:false,message:"Công đoạn không hợp lệ"}); if(selectedProcessId!==null){const processScope=getAssignmentScope(req.user,"p.id");const [allowed]=await db.promise().query(`SELECT p.id FROM processes p WHERE p.id=? AND p.status='active' ${processScope.clause} LIMIT 1`,[selectedProcessId,...processScope.params]);if(!allowed.length)return res.status(404).json({success:false,message:"Công đoạn không tồn tại hoặc nằm ngoài phạm vi được phân công"});}
  // Detailed product pages are opt-in and require a single authorized process.
  const rawProductPage=req.query.product_page;
  const productPage=rawProductPage==null?null:Number(rawProductPage);
  if(productPage!==null&&(selectedProcessId===null||!Number.isSafeInteger(productPage)||productPage<1||productPage>10000))return res.status(400).json({success:false,message:"Trang sản phẩm không hợp lệ"});
  const productsOnly=req.query.products_only==='1';
  if(productsOnly&&productPage===null)return res.status(400).json({success:false,message:"Thiếu trang sản phẩm"});
  const expectedToken=req.query.product_snapshot;
  if(productPage!==null&&productPage>1&&(typeof expectedToken!=="string"||!/^[a-f0-9]{64}$/.test(expectedToken)))return res.status(400).json({success:false,code:"PRODUCT_SNAPSHOT_REQUIRED",message:"Thiếu phiên dữ liệu sản phẩm. Vui lòng tải lại."});
  if(expectedToken!=null&&(typeof expectedToken!=="string"||!/^[a-f0-9]{64}$/.test(expectedToken)))return res.status(400).json({success:false,code:"PRODUCT_SNAPSHOT_REQUIRED",message:"Phiên dữ liệu sản phẩm không hợp lệ. Vui lòng tải lại."});
  const productLimit=productPage===null?8:MAX_PRODUCTS+1;
  const productOffset=0;
  const scopeKey=[req.user.role,String(req.user.id),selectedProcessId,from,to];
  const cacheKey=`dashboard:${req.user.role}:${req.user.id}:${selectedProcessId||"all"}:${from}:${to}:products:${productPage??"top"}:${productsOnly?"only":"summary"}`,cached=productPage===null?dashboardCache.get(cacheKey):undefined; if(cached){res.setHeader("X-KTC-Cache","HIT");return res.json(cached)}
    const scopedUser = {...req.user,__dashboardProcessId:selectedProcessId};
    const scope=getScopeSql(scopedUser),processScope=getAssignmentScope(req.user,"p.id");
    // Product-only requests pass the same date, process and assignment checks,
    // then return before scheduling any KPI queries.
    if(productsOnly){
      const [rows]=await queryProducts(scope,from,to,productLimit,productOffset);
      const page=buildProductPage(mapProductRows(rows),{page:productPage,scopeKey,expectedToken});
      if(page.status)return res.status(page.status).json({success:false,code:page.code,message:page.message});
      const payload={success:true,data:{from,to,...page}};
      res.setHeader("X-KTC-Cache","MISS");return res.json(payload);
    }
    const reportPlanScope=getScopeSql(scopedUser,"plan_report");
    const machinePlanScope=getScopeSql(scopedUser,"plan_report");
    const [[processes],[pendingRows],[totalsRows],[processRows],[dailyRows],[shiftRows],[productRows],[planRows]]=await Promise.all([
      db.promise().query(`SELECT p.id,p.process_code,p.process_name FROM processes p WHERE p.status='active' ${processScope.clause} ORDER BY p.process_name`,processScope.params),
      db.promise().query(`SELECT COUNT(*) AS pending_count FROM production_reports_temp r WHERE r.work_date BETWEEN ? AND ? AND r.status IN ('pending','need_fix') ${scope.clause}`,[from,to,...scope.params]),
      db.promise().query(`SELECT COUNT(*) AS approved_count,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR (r.process_id IN (7,60003) AND r.tt_ok<>FLOOR(r.tt_ok)) OR (r.process_id IN (8,60002) AND r.tt_ok<>ROUND(r.tt_ok,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR r.tt_ok<>FLOOR(r.tt_ok)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ok),0) END AS total_ok,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR (r.process_id IN (7,60003) AND r.tt_ng<>FLOOR(r.tt_ng)) OR (r.process_id IN (8,60002) AND r.tt_ng<>ROUND(r.tt_ng,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR r.tt_ng<>FLOOR(r.tt_ng)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ng),0) END AS total_ng,SUM(CASE WHEN r.process_id IN (7,8,60002,60003) THEN r.deduction_time ELSE NULL END) AS can_deduction_hours FROM production_reports r WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause}`,[from,to,...scope.params]),
      db.promise().query(`SELECT r.process_id,p.process_code,p.process_name,COUNT(*) AS report_count,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR (r.process_id IN (7,60003) AND r.tt_ok<>FLOOR(r.tt_ok)) OR (r.process_id IN (8,60002) AND r.tt_ok<>ROUND(r.tt_ok,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR r.tt_ok<>FLOOR(r.tt_ok)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ok),0) END AS ok,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR (r.process_id IN (7,60003) AND r.tt_ng<>FLOOR(r.tt_ng)) OR (r.process_id IN (8,60002) AND r.tt_ng<>ROUND(r.tt_ng,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR r.tt_ng<>FLOOR(r.tt_ng)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ng),0) END AS ng FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause} GROUP BY r.process_id,p.process_code,p.process_name ORDER BY p.process_name`,[from,to,...scope.params]),
      db.promise().query(`SELECT DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,COUNT(*) AS report_count,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR (r.process_id IN (7,60003) AND r.tt_ok<>FLOOR(r.tt_ok)) OR (r.process_id IN (8,60002) AND r.tt_ok<>ROUND(r.tt_ok,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR r.tt_ok<>FLOOR(r.tt_ok)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ok),0) END AS ok,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR (r.process_id IN (7,60003) AND r.tt_ng<>FLOOR(r.tt_ng)) OR (r.process_id IN (8,60002) AND r.tt_ng<>ROUND(r.tt_ng,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR r.tt_ng<>FLOOR(r.tt_ng)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ng),0) END AS ng FROM production_reports r WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause} GROUP BY r.work_date ORDER BY r.work_date`,[from,to,...scope.params]),
      db.promise().query(`SELECT COALESCE(NULLIF(TRIM(r.shift),''),'Chưa xác định') AS shift,COUNT(*) AS report_count,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR (r.process_id IN (7,60003) AND r.tt_ok<>FLOOR(r.tt_ok)) OR (r.process_id IN (8,60002) AND r.tt_ok<>ROUND(r.tt_ok,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ok IS NULL OR r.tt_ok<0 OR r.tt_ok<>FLOOR(r.tt_ok)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ok),0) END AS ok,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR (r.process_id IN (7,60003) AND r.tt_ng<>FLOOR(r.tt_ng)) OR (r.process_id IN (8,60002) AND r.tt_ng<>ROUND(r.tt_ng,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.tt_ng IS NULL OR r.tt_ng<0 OR r.tt_ng<>FLOOR(r.tt_ng)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.tt_ng),0) END AS ng FROM production_reports r WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause} GROUP BY COALESCE(NULLIF(TRIM(r.shift),''),'Chưa xác định') ORDER BY shift`,[from,to,...scope.params]),
      // CAN/EP worker quantities and targets belong to the approved parent, not its physical machine lines.
      // Suppress the machine join for these processes; other processes retain their original line grain.
      queryProducts(scope,from,to,productLimit,productOffset),
      db.promise().query(`SELECT r.process_id,COUNT(CASE WHEN r.process_id IN (6,60004) OR r.process_id IN (SELECT id FROM processes WHERE process_code='XLBV') OR (r.process_id IN (7,8,60002,60003) AND (r.standard_output IS NULL OR r.actual_time IS NULL OR r.standard_output<0 OR r.actual_time<0)) THEN 1 END) AS unknown_worker_plan_count,COALESCE(SUM(CASE WHEN r.process_id IN (6,60004) OR r.process_id IN (SELECT id FROM processes WHERE process_code='XLBV') THEN NULL WHEN r.process_id=5 AND JSON_EXTRACT(r.extra_data, '$.k2_shortage_hours') IS NOT NULL THEN COALESCE(r.standard_output*r.actual_time,0)*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('CAN','EP'))) THEN CASE WHEN r.standard_output IS NOT NULL AND r.actual_time IS NOT NULL THEN r.standard_output*r.actual_time ELSE 0 END WHEN (UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) THEN CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('MAI','DO','GC')) THEN COALESCE(ml.net_capacity,0)*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE COALESCE(ml.planned_quantity,0) END WHEN COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0 THEN r.standard_output*r.actual_time*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE 0 END),0) AS planned_quantity,COALESCE(SUM(CASE WHEN r.process_id IN (7,8,60002,60003) THEN COALESCE(r.actual_time,0) WHEN (UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) THEN COALESCE(ml.machine_hours,0) ELSE COALESCE(r.actual_time,0) END),0)*60 AS planned_minutes,COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) THEN CASE WHEN r.standard_output>0 AND r.actual_time>0 THEN 1 END WHEN ((UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) AND COALESCE(ml.plan_line_count,0)>0) OR ((UPPER(COALESCE(r.operation_mode,''))<>'MACHINE' AND NOT (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) AND COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0) THEN 1 END) AS plan_count FROM production_reports r LEFT JOIN (SELECT report_id,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0) ELSE 0 END) AS planned_quantity,SUM(GREATEST(0,COALESCE(machine_time_hours,0)-COALESCE(deduction_time_hours,0))*COALESCE(standard_output,0)) AS net_capacity,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS machine_hours,COUNT(CASE WHEN COALESCE(machine_time_hours,0)>0 AND COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0)>0 THEN 1 END) AS plan_line_count FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${reportPlanScope.clause}) GROUP BY report_id) ml ON ml.report_id=r.id WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause} GROUP BY r.process_id`,[from,to,...reportPlanScope.params,from,to,...scope.params])
    ]);
    const machineScope=getScopeSql(scopedUser,"r");
    const eventScope=getMachineQueryScope(req.user,"e",selectedProcessId);
    const legacyMachineScope=getMachineQueryScope(req.user,"r",selectedProcessId);
    const [[[machineTotals]],[[workerTotals]],[workerRows],[machineRows],[machinePlanRows]]=await Promise.all([
      db.promise().query(`SELECT COUNT(DISTINCT e.machine_id) AS machine_count,COUNT(*) AS machine_line_count,CASE WHEN COUNT(*)>COUNT((e.machine_time_hours-e.physical_deduction_hours)) THEN NULL ELSE COALESCE(SUM((e.machine_time_hours-e.physical_deduction_hours)),0) END AS total_machine_hours,CASE WHEN COUNT(*)>COUNT(e.machine_time_hours) THEN NULL ELSE COALESCE(SUM(e.machine_time_hours),0) END AS gross_machine_hours,CASE WHEN COUNT(*)>COUNT(e.physical_deduction_hours) THEN NULL ELSE COALESCE(SUM(e.physical_deduction_hours),0) END AS physical_deduction_hours,COALESCE(SUM(e.maximum_output),0) AS maximum_output,COALESCE(SUM(e.physical_counted_output),0) AS counted_output,COALESCE(SUM(e.physical_ok_quantity),0) AS machine_ok,COALESCE(SUM(e.physical_ng_quantity),0) AS machine_ng FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause}`,[from,to,...eventScope.params]),
      db.promise().query(`SELECT COUNT(DISTINCT r.worker_id) AS worker_count,COUNT(CASE WHEN p.process_code='XLBV' OR r.process_id IN (6,60004) THEN 1 END) AS unresolved_xlbv_count,CASE WHEN COUNT(CASE WHEN UPPER(p.process_code)='GC' AND g.worker_id IS NOT NULL AND (g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN UPPER(p.process_code)='GC' AND g.worker_id IS NOT NULL THEN CASE WHEN r.id=(SELECT MIN(gr.id) FROM production_reports gr WHERE gr.worker_id=g.worker_id AND gr.process_id=g.process_id AND gr.status='approved' AND gr.work_date=r.work_date AND gr.process_id=r.process_id AND BINARY JSON_UNQUOTE(JSON_EXTRACT(gr.extra_data,'$.gc_group_request_id'))=BINARY g.gc_group_request_id AND NOT EXISTS (SELECT 1 FROM production_reports sc WHERE JSON_UNQUOTE(JSON_EXTRACT(sc.extra_data,'$.split_from_report_id'))=CAST(gr.id AS CHAR)) ${getScopeSql(scopedUser,'gr').clause}) THEN g.worker_total_hours-g.worker_deduction_hours ELSE 0 END WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(r.operation_mode,''))='MACHINE' THEN COALESCE(x.worker_hours,0) ELSE COALESCE(r.actual_time,0) END),0) END AS actual_worker_hours,COALESCE(SUM(x.earned_standard_hours),0) AS earned_standard_hours FROM production_reports r JOIN processes p ON p.id=r.process_id LEFT JOIN (SELECT report_id,SUM(earned_standard_hours) AS earned_standard_hours,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS worker_hours FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${machinePlanScope.clause}) GROUP BY report_id) x ON x.report_id=r.id LEFT JOIN gc_worker_report_groups g ON UPPER(p.process_code)='GC' AND g.worker_id=r.worker_id AND g.process_id=r.process_id AND g.work_date=r.work_date AND BINARY g.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(r.extra_data,'$.gc_group_request_id')) WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${machineScope.clause}`,[...getScopeSql(scopedUser,'gr').params,from,to,...machinePlanScope.params,from,to,...machineScope.params]),
      db.promise().query(`SELECT r.worker_id,w.worker_code,u.full_name,COUNT(*) AS report_count,CASE WHEN COUNT(*)=0 OR (COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN NOT (r.process_id IN (8,60002)) THEN 1 END)>0) OR COUNT(CASE WHEN r.process_id IN (7,8,60002,60003) AND (r.actual_output IS NULL OR r.actual_output<0 OR (r.process_id IN (7,60003) AND r.actual_output<>FLOOR(r.actual_output)) OR (r.process_id IN (8,60002) AND r.actual_output<>ROUND(r.actual_output,2))) THEN 1 END)>0 OR COUNT(CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3')) AND (r.actual_output IS NULL OR r.actual_output<0 OR r.actual_output<>FLOOR(r.actual_output)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(r.actual_output),0) END AS actual_output,(COUNT(CASE WHEN p.process_code='XLBV' OR r.process_id IN (6,60004) OR ((p.process_code IN ('CAN','EP') OR r.process_id IN (7,8,60002,60003)) AND (r.standard_output IS NULL OR r.actual_time IS NULL OR r.standard_output<0 OR r.actual_time<0)) THEN 1 END) + CASE WHEN COUNT(CASE WHEN r.process_id IN (8,60002) THEN 1 END)>0 AND COUNT(CASE WHEN r.process_id NOT IN (8,60002) THEN 1 END)>0 THEN 1 ELSE 0 END) AS unknown_worker_plan_count,COUNT(CASE WHEN (p.process_code IN ('CAN','EP') OR r.process_id IN (7,8,60002,60003)) THEN 1 END) AS common_hourly_count,COALESCE(SUM(CASE WHEN r.process_id IN (6,60004) OR r.process_id IN (SELECT id FROM processes WHERE process_code='XLBV') THEN NULL WHEN r.process_id=5 AND JSON_EXTRACT(r.extra_data, '$.k2_shortage_hours') IS NOT NULL THEN COALESCE(r.standard_output*r.actual_time,0)*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 WHEN (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('CAN','EP'))) THEN CASE WHEN r.standard_output IS NOT NULL AND r.actual_time IS NOT NULL THEN r.standard_output*r.actual_time ELSE 0 END WHEN UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0) THEN CASE WHEN r.process_id IN (SELECT id FROM processes WHERE process_code IN ('MAI','DO','GC')) THEN COALESCE(ml.net_capacity,0)*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE COALESCE(ml.planned_quantity,0) END WHEN COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0 THEN r.standard_output*r.actual_time*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE 0 END),0) AS planned_output,CASE WHEN COUNT(CASE WHEN UPPER(p.process_code)='GC' AND g.worker_id IS NOT NULL AND (g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN UPPER(p.process_code)='GC' AND g.worker_id IS NOT NULL THEN CASE WHEN r.id=(SELECT MIN(gr.id) FROM production_reports gr WHERE gr.worker_id=g.worker_id AND gr.process_id=g.process_id AND gr.status='approved' AND gr.work_date=r.work_date AND gr.process_id=r.process_id AND BINARY JSON_UNQUOTE(JSON_EXTRACT(gr.extra_data,'$.gc_group_request_id'))=BINARY g.gc_group_request_id AND NOT EXISTS (SELECT 1 FROM production_reports sc WHERE JSON_UNQUOTE(JSON_EXTRACT(sc.extra_data,'$.split_from_report_id'))=CAST(gr.id AS CHAR)) ${getScopeSql(scopedUser,'gr').clause}) THEN g.worker_total_hours-g.worker_deduction_hours ELSE 0 END WHEN UPPER(p.process_code)='GC' AND UPPER(COALESCE(r.operation_mode,''))='MACHINE' THEN COALESCE(ml.worker_hours,0) ELSE COALESCE(r.actual_time,0) END),0) END AS worker_hours FROM production_reports r JOIN processes p ON p.id=r.process_id JOIN workers w ON w.id=r.worker_id JOIN users u ON u.id=w.user_id LEFT JOIN (SELECT report_id,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0) ELSE 0 END) AS planned_quantity,SUM(GREATEST(0,COALESCE(machine_time_hours,0)-COALESCE(deduction_time_hours,0))*COALESCE(standard_output,0)) AS net_capacity,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS worker_hours,COUNT(CASE WHEN COALESCE(machine_time_hours,0)>0 AND COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0)>0 THEN 1 END) AS plan_line_count FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${reportPlanScope.clause}) GROUP BY report_id) ml ON ml.report_id=r.id LEFT JOIN gc_worker_report_groups g ON UPPER(p.process_code)='GC' AND g.worker_id=r.worker_id AND g.process_id=r.process_id AND g.work_date=r.work_date AND BINARY g.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(r.extra_data,'$.gc_group_request_id')) WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) ${scope.clause} GROUP BY r.worker_id,w.worker_code,u.full_name ORDER BY actual_output DESC,w.worker_code ASC`,[...getScopeSql(scopedUser,'gr').params,from,to,...reportPlanScope.params,from,to,...scope.params]),
      db.promise().query(`SELECT z.machine_id,z.machine_code,SUM(z.run_count) AS run_count,CASE WHEN COUNT(*)>COUNT(z.machine_hours) THEN NULL ELSE SUM(z.machine_hours) END AS machine_hours,SUM(z.maximum_output) AS maximum_output,SUM(z.counted_output) AS counted_output,SUM(z.ok) AS ok,SUM(z.ng) AS ng FROM (SELECT e.machine_id,e.machine_code,COUNT(*) run_count,CASE WHEN COUNT(*)>COUNT((e.machine_time_hours-e.physical_deduction_hours)) THEN NULL ELSE SUM((e.machine_time_hours-e.physical_deduction_hours)) END machine_hours,SUM(e.maximum_output) maximum_output,SUM(e.physical_counted_output) counted_output,SUM(e.physical_ok_quantity) ok,SUM(e.physical_ng_quantity) ng FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause} GROUP BY e.machine_id,e.machine_code UNION ALL SELECT ml.machine_id,ml.machine_code,COUNT(*) run_count,SUM(ml.machine_time_hours) machine_hours,SUM(ml.maximum_output) maximum_output,SUM(ml.counted_output) counted_output,SUM(ml.ok_quantity) ok,SUM(ml.ng_quantity) ng FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) AND ml.machine_event_id IS NULL ${legacyMachineScope.clause} GROUP BY ml.machine_id,ml.machine_code) z GROUP BY z.machine_id,z.machine_code ORDER BY z.machine_code`,[from,to,...eventScope.params,from,to,...legacyMachineScope.params]),
      db.promise().query(`SELECT z.machine_id,COALESCE(MAX(z.machine_code),MAX(m.machine_code),MAX(m.machine_name),CAST(z.machine_id AS CHAR)) AS machine_code,SUM(z.planned_quantity) planned_quantity,CASE WHEN COUNT(*)>COUNT(z.planned_minutes) THEN NULL ELSE SUM(z.planned_minutes) END planned_minutes,SUM(z.plan_count) plan_count FROM (SELECT e.machine_id,e.machine_code,SUM(e.maximum_output) planned_quantity,CASE WHEN COUNT(*)>COUNT(e.machine_time_hours-e.physical_deduction_hours) THEN NULL ELSE SUM(e.machine_time_hours-e.physical_deduction_hours)*60 END planned_minutes,COUNT(*) plan_count FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause} GROUP BY e.machine_id,e.machine_code UNION ALL SELECT ml.machine_id,ml.machine_code,SUM(ml.maximum_output) planned_quantity,SUM(ml.machine_time_hours)*60 planned_minutes,COUNT(*) plan_count FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(r.id AS CHAR)) AND ml.machine_event_id IS NULL ${legacyMachineScope.clause} GROUP BY ml.machine_id,ml.machine_code) z LEFT JOIN machines m ON m.id=z.machine_id GROUP BY z.machine_id ORDER BY machine_code`,[from,to,...eventScope.params,from,to,...legacyMachineScope.params])
    ]);
    // CAN/EP use approved machine lines, not GC physical events. Reuse the
    // already scoped, de-duplicated machine summary for their headline KPI.
    // Keep existing physical-event semantics for GC and mixed-unit views.
    const selectedCode=String(processes.find(p=>Number(p.id)===selectedProcessId)?.process_code||'').trim().toUpperCase();
    const commonMachineKpi=['CAN','EP'].includes(selectedCode)||[7,8,60002,60003].includes(selectedProcessId);
    const machineKpi=commonMachineKpi ? {
      machine_count:new Set(machineRows.map(row=>Number(row.machine_id)).filter(id=>id>0)).size,
      machine_line_count:machineRows.reduce((n,row)=>n+mapNumber(row.run_count),0),
      total_machine_hours:machineRows.reduce((n,row)=>n+mapNumber(row.machine_hours),0),
      maximum_output:machineRows.reduce((n,row)=>n+mapNumber(row.maximum_output),0),
      counted_output:machineRows.reduce((n,row)=>n+mapNumber(row.counted_output),0),
      machine_ok:machineRows.reduce((n,row)=>n+mapNumber(row.ok),0),
      machine_ng:machineRows.reduce((n,row)=>n+mapNumber(row.ng),0)
    } : machineTotals;
    const totals=totalsRows[0]||{},totalOk=nullableNumber(totals.total_ok),totalNg=nullableNumber(totals.total_ng),total=totalOk===null||totalNg===null?null:totalOk+totalNg;
    const productData=productPage===null?{product_summary:mapProductRows(productRows)}:buildProductPage(mapProductRows(productRows),{page:productPage,scopeKey,expectedToken});
    if(productData.status)return res.status(productData.status).json({success:false,code:productData.code,message:productData.message});
    const payload={success:true,data:{from,to,pending_count:mapNumber(pendingRows[0]?.pending_count),approved_count:mapNumber(totals.approved_count),total_ok:totalOk,total_ng:totalNg,...(['CAN','EP'].includes(selectedCode)||[7,8,60002,60003].includes(selectedProcessId)?{deduction_hours:nullableNumber(totals.can_deduction_hours)}:{}),ng_rate:total!==null&&total>0?totalNg/total*100:null,processes,process_summary:processRows.map(r=>({process_id:Number(r.process_id),process_code:r.process_code,process_name:r.process_name,report_count:mapNumber(r.report_count),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng)})),plan_summary:planRows.map(r=>({process_id:Number(r.process_id),planned_quantity:mapNumber(r.unknown_worker_plan_count)>0?null:nullableNumber(r.planned_quantity),planned_minutes:[6,60004].includes(Number(r.process_id))?null:mapNumber(r.planned_minutes),plan_count:[6,60004].includes(Number(r.process_id))?null:mapNumber(r.plan_count)})),shift_summary:shiftRows.map(r=>({shift:r.shift,report_count:mapNumber(r.report_count),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng)})),daily_summary:dailyRows.map(r=>({work_date:r.work_date,report_count:mapNumber(r.report_count),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng)})),...productData,machine_performance:{machine_count:mapNumber(machineKpi?.machine_count),machine_line_count:mapNumber(machineKpi?.machine_line_count),total_machine_hours:nullableNumber(machineKpi?.total_machine_hours),...(!commonMachineKpi?{gross_machine_hours:nullableNumber(machineKpi?.gross_machine_hours),physical_deduction_hours:nullableNumber(machineKpi?.physical_deduction_hours),net_machine_hours:nullableNumber(machineKpi?.total_machine_hours)}:{}),maximum_output:mapNumber(machineKpi?.maximum_output),counted_output:mapNumber(machineKpi?.counted_output),total_ok:mapNumber(machineKpi?.machine_ok),total_ng:mapNumber(machineKpi?.machine_ng),efficiency_percent:mapNumber(machineKpi?.maximum_output)>0?mapNumber(machineKpi?.counted_output)/mapNumber(machineKpi?.maximum_output)*100:0},worker_performance:{worker_count:mapNumber(workerTotals?.worker_count),actual_worker_hours:nullableNumber(workerTotals?.actual_worker_hours),earned_standard_hours:mapNumber(workerTotals?.unresolved_xlbv_count)>0?null:mapNumber(workerTotals?.earned_standard_hours),efficiency_percent:mapNumber(workerTotals?.unresolved_xlbv_count)>0||workerTotals?.actual_worker_hours==null?null:mapNumber(workerTotals?.actual_worker_hours)>0?mapNumber(workerTotals?.earned_standard_hours)/mapNumber(workerTotals?.actual_worker_hours)*100:0},worker_summary:workerRows.map(r=>({worker_id:Number(r.worker_id),worker_code:r.worker_code,full_name:r.full_name,report_count:mapNumber(r.report_count),actual_output:nullableNumber(r.actual_output),planned_output:mapNumber(r.unknown_worker_plan_count)>0?null:nullableNumber(r.planned_output),worker_hours:nullableNumber(r.worker_hours),completion_percent:r.actual_output==null||mapNumber(r.unknown_worker_plan_count)>0?null:mapNumber(r.planned_output)>0?mapNumber(r.actual_output)/mapNumber(r.planned_output)*100:mapNumber(r.common_hourly_count)>0?null:0})),machine_summary:machineRows.map(r=>({machine_id:Number(r.machine_id),machine_code:r.machine_code,run_count:mapNumber(r.run_count),machine_hours:nullableNumber(r.machine_hours),maximum_output:mapNumber(r.maximum_output),counted_output:mapNumber(r.counted_output),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng),efficiency_percent:mapNumber(r.maximum_output)>0?mapNumber(r.counted_output)/mapNumber(r.maximum_output)*100:0})),machine_plan_summary:machinePlanRows.map(r=>({machine_id:Number(r.machine_id),machine_code:String(r.machine_code||r.machine_id),planned_quantity:mapNumber(r.planned_quantity),planned_minutes:nullableNumber(r.planned_minutes),plan_count:mapNumber(r.plan_count)}))}};

    // Match the accepted Manager monthly projection and physical-event accounting.
    if(selectedCode==='GC'||selectedProcessId===null){
      const [rows]=await db.promise().query(`SELECT pr.*,w.worker_code,p.process_code,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE(NULLIF(pr.actual_time,0),GREATEST(0,
                    (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                       FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                    - COALESCE(pr.deduction_time,0)),0)
                  ELSE COALESCE(NULLIF(pr.actual_time,0),(
                    SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0)))
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.actual_time
              END AS actual_time,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND UPPER(COALESCE(p.process_code,''))='GC'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                THEN (SELECT SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)))
                        FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                ELSE pr.actual_time
              END AS worker_participation_hours,
              pr.deduction_time AS worker_deduction_snapshot,
              CASE
                WHEN UPPER(COALESCE(pr.operation_mode,''))='MACHINE'
                 AND EXISTS (SELECT 1 FROM production_report_machine_lines ml WHERE ml.report_id=pr.id)
                 AND COALESCE(pr.standard_output,0)=0
                THEN CASE WHEN UPPER(COALESCE(p.process_code,''))='GC'
                  THEN COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0)
                  ELSE COALESCE((
                    SELECT SUM(
                             GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))
                             * GREATEST(0,COALESCE(ml.standard_output,0))
                           )
                           / NULLIF(SUM(GREATEST(0,COALESCE(ml.machine_time_hours,0)-COALESCE(ml.deduction_time_hours,0))),0)
                      FROM production_report_machine_lines ml WHERE ml.report_id=pr.id
                  ),0) END
                ELSE pr.standard_output
              END AS standard_output
         FROM production_reports pr LEFT JOIN workers w ON pr.worker_id=w.id
         JOIN processes p ON pr.process_id=p.id
         WHERE p.process_code='GC' AND pr.status='approved' AND pr.work_date BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM production_reports sc WHERE JSON_UNQUOTE(JSON_EXTRACT(sc.extra_data,'$.split_from_report_id'))=CAST(pr.id AS CHAR))
         ${getScopeSql(scopedUser,'pr').clause}`,[from,to,...getScopeSql(scopedUser,'pr').params]);
      const gcMachineReports = rows.filter((report) =>
        String(report.process_code || '').trim().toUpperCase() === 'GC'
        && String(report.operation_mode || '').trim().toUpperCase() === 'MACHINE'
      );
      const machineEventsById = new Map();
      if (gcMachineReports.length) {
        const reportIds = gcMachineReports.map((report) => Number(report.id)).filter((id) => Number.isSafeInteger(id) && id > 0);
        if (reportIds.length) {
          const placeholders = reportIds.map(() => '?').join(',');
          const [machineRows] = await db.promise().query(
            `SELECT ml.*, pe.id AS accounting_event_id,
                    pe.machine_time_hours AS accounting_event_hours,
                    pe.physical_deduction_hours AS accounting_event_deduction_hours
               FROM production_report_machine_lines ml
               LEFT JOIN machine_production_events pe ON pe.id=ml.machine_event_id
              WHERE ml.report_id IN (${placeholders})
              ORDER BY ml.report_id,ml.sort_order,ml.id`,
            reportIds,
          );
          const linesByReport = new Map();
          for (const machineRow of machineRows || []) {
            const reportId = Number(machineRow.report_id);
            const line = { ...machineRow };
            delete line.accounting_event_id;
            delete line.accounting_event_hours;
            delete line.accounting_event_deduction_hours;
            if (!linesByReport.has(reportId)) linesByReport.set(reportId, []);
            linesByReport.get(reportId).push(line);
            const eventId = Number(machineRow.accounting_event_id);
            if (Number.isSafeInteger(eventId) && eventId > 0) {
              machineEventsById.set(eventId, {
                id: eventId,
                machine_time_hours: machineRow.accounting_event_hours,
                physical_deduction_hours: machineRow.accounting_event_deduction_hours,
              });
            }
          }
          for (const report of gcMachineReports) report.machineLines = linesByReport.get(Number(report.id)) || [];
        }
      }

      const workerMonths=buildGcMonthlyScoreSummaries(rows);
      const machineMonths=buildGcMachineMonthlySummaries(gcMachineReports,machineEventsById);
      const sum=(items,key)=>items.some(item=>item[key]==null)?null:items.reduce((n,item)=>n+Number(item[key]),0);
      payload.data.gc_monthly_summary=workerMonths;
      payload.data.gc_machine_monthly_summary=machineMonths;
      for(const item of payload.data.plan_summary){
        if(!rows.some(r=>Number(r.process_id)===item.process_id))continue;
        const scoped=rows.filter(r=>Number(r.process_id)===item.process_id);
        item.planned_quantity=sum(buildGcMonthlyScoreSummaries(scoped),'planned_output');
        const hours=sum(scoped,'actual_time');
        item.planned_minutes=hours===null?null:hours*60;
      }
      if(selectedCode==='GC'){
        for(const item of payload.data.worker_summary){
          const months=workerMonths.filter(r=>r.worker_id===item.worker_id);
          if(!months.length)continue;
          item.planned_output=sum(months,'planned_output');
          item.worker_hours=sum(months,'worker_hours');
          item.worker_deduction_hours=sum(months,'worker_deduction_hours');
          item.completion_percent=item.actual_output==null||!(item.planned_output>0)?null:item.actual_output/item.planned_output*100;
          if(months.length===1)item.score=months[0].score;
        }
        payload.data.worker_performance.actual_worker_hours=sum(workerMonths,'worker_hours');
        payload.data.worker_performance.worker_deduction_hours=sum(workerMonths,'worker_deduction_hours');
        const wp=payload.data.worker_performance;
        wp.efficiency_percent=wp.actual_worker_hours>0?wp.earned_standard_hours/wp.actual_worker_hours*100:null;
        if(machineMonths.length){
          const mp=payload.data.machine_performance;
          mp.gross_machine_hours=sum(machineMonths,'machine_hours');
          mp.physical_deduction_hours=sum(machineMonths,'machine_deduction_hours');
          mp.net_machine_hours=sum(machineMonths,'net_machine_hours');
          mp.total_machine_hours=mp.net_machine_hours;
        }
      }
    }
    // Use the same approved, scoped and split-parent-filtered rows as other dashboard KPIs.
    if(selectedCode==='XLBV'||selectedProcessId===null){
      const [xlbvRows]=await db.promise().query(`SELECT r.id,r.worker_id,r.process_id,r.product_name,DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,r.actual_time,r.standard_output,r.training_percent_snapshot,r.actual_output,r.tt_ok,r.tt_ng,r.extra_data FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE p.process_code='XLBV' AND r.status='approved' AND r.work_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id'))=CAST(r.id AS CHAR)) ${scope.clause}`,[from,to,...scope.params]);
      const groups=new Map();
      for(const row of Array.from(new Map(xlbvRows.map(r=>[String(r.id),r])).values())){const month=String(row.work_date instanceof Date?row.work_date.toISOString():row.work_date).slice(0,7);const key=String(row.worker_id)+':'+month;if(!groups.has(key))groups.set(key,{worker_id:Number(row.worker_id),month,rows:[]});groups.get(key).rows.push(row);}
      const unique=Array.from(new Map(xlbvRows.map(r=>[String(r.id),r])).values());
      payload.data.xlbv_summary=summarizeSaved(unique);
      for(const item of payload.data.plan_summary){const rows=unique.filter(r=>Number(r.process_id)===item.process_id);if(!rows.length)continue;const m=summarizeSaved(rows);item.planned_quantity=m.E4;}
      for(const item of payload.data.worker_summary){const rows=unique.filter(r=>Number(r.worker_id)===item.worker_id);if(!rows.length||rows.length!==item.report_count)continue;const m=summarizeSaved(rows);item.planned_output=m.E4;item.completion_percent=m.G4===null?null:m.G4*100;item.score=m.H4;}
      if(selectedCode==='XLBV'&&Array.isArray(payload.data.product_summary)){for(const item of payload.data.product_summary){const rows=unique.filter(r=>String(r.product_name||'').trim()===item.product_code);if(rows.length)item.planned_quantity=summarizeSaved(rows).E4;}}
      payload.data.xlbv_monthly_summary=Array.from(groups.values(),g=>({worker_id:g.worker_id,month:g.month,...summarizeSaved(g.rows)}));
    }
    if (productPage===null && generation === cacheGeneration) dashboardCache.set(cacheKey,payload,DASHBOARD_CACHE_TTL_MS);res.setHeader("X-KTC-Cache","MISS");return res.json(payload);
  }catch(error){return next(error)}
};
