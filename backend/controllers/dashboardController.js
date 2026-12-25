const db = require("../config/db");
const { buildGiaCongMachineAccounting } = require("../services/giaCongMachineAccounting");
const { buildGcMonthlyScoreSummaries, buildGcMachineMonthlySummaries } = require("../services/gcMonthlyScoreSummary");
const { loadGcMonthlyMachineAccounting, gcMonthlyWorkerProjection } = require("../services/gcMonthlyAccountingData");
const { validProcessQuantity } = require("../../shared/productionMetricPrimitives.cjs");
const { buildSx3MonthlySummaries } = require("../services/sx3MonthlySummary");
const { summarizeSaved, savedMapping } = require("../../shared/xlbvSavedSummary.cjs");
const { buildMaiDoMonthlySummaries, buildInspectionMonthlySummaries, buildCommonProcessMonthlySummaries } = require("../services/maiDoMonthlySummary");
const { dashboardSummaryCache: dashboardCache, invalidateDashboardCache } = require("../services/dashboardSummaryCache");


const DASHBOARD_CACHE_TTL_MS = Number(process.env.DASHBOARD_CACHE_TTL_MS || 15_000);
const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
function officialReportSql(alias) { return `AND LOWER(TRIM(COALESCE(${alias}.status, ''))) = 'approved' AND NOT EXISTS (SELECT 1 FROM production_reports split_child WHERE JSON_UNQUOTE(JSON_EXTRACT(split_child.extra_data, '$.split_from_report_id')) = CAST(${alias}.id AS CHAR))`; }

// A GC machine child references one independent attendance group. Count its net
// labor once at the first official child, and never infer missing labor from machine time.
const gcWorkerGroupJoin = " LEFT JOIN gc_worker_report_groups g ON UPPER(p.process_code)='GC' AND UPPER(COALESCE(r.operation_mode,''))='MACHINE' AND g.worker_id=r.worker_id AND g.process_id=r.process_id AND g.work_date=r.work_date AND g.shift=r.shift AND g.gc_group_request_id=BINARY JSON_UNQUOTE(JSON_EXTRACT(r.extra_data,'$.gc_group_request_id'))";
function gcWorkerHoursAggregateSql(){
 const isGc="UPPER(p.process_code)='GC' AND UPPER(COALESCE(r.operation_mode,''))='MACHINE'";
 const unknown="g.worker_id IS NULL OR g.worker_total_hours IS NULL OR g.worker_deduction_hours IS NULL OR g.worker_total_hours<g.worker_deduction_hours";
 const firstOfficial=`SELECT MIN(gr.id) FROM production_reports gr WHERE gr.worker_id=g.worker_id AND gr.process_id=g.process_id AND gr.work_date=g.work_date AND gr.shift=g.shift AND UPPER(COALESCE(gr.operation_mode,''))='MACHINE' AND BINARY JSON_UNQUOTE(JSON_EXTRACT(gr.extra_data,'$.gc_group_request_id'))=g.gc_group_request_id ${officialReportSql("gr")}`;
 return `CASE WHEN COUNT(CASE WHEN (${isGc} AND (${unknown})) OR (UPPER(TRIM(p.process_code))='MAI' AND (r.actual_time IS NULL OR r.actual_time<0)) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN ${isGc} THEN CASE WHEN r.id=(${firstOfficial}) THEN g.worker_total_hours-g.worker_deduction_hours ELSE 0 END ELSE COALESCE(r.actual_time,0) END),0) END`;
}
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
function nullableNumber(value) { if (value == null || String(value).trim() === "") return null; const n=Number(value); return Number.isFinite(n) ? n : null; }
function mapNumber(value) { return Number(value || 0); }
// Legacy SQL rollups cannot represent unknown XLBV/SX3 quantities.
function maskUnknownQuantities(data, rows, isKnown) {
  for (const row of rows) {
    for (const [field, key] of [['tt_ok','ok'], ['tt_ng','ng']]) {
      if (isKnown(row, field)) continue;
      data['total_' + key] = null;
      data.ng_rate = null;
      for (const item of data.process_summary) {
        if (Number(item.process_id) === Number(row.process_id)) item[key] = null;
      }
      for (const item of data.daily_summary) {
        if (String(item.work_date).slice(0,10) === String(row.work_date).slice(0,10)) item[key] = null;
      }
      const shift = String(row.shift ?? '').trim() || 'Chưa xác định';
      for (const item of data.shift_summary) {
        if (item.shift === shift) item[key] = null;
      }
    }
  }
}
exports.clearDashboardCache = invalidateDashboardCache;
exports.getSummary = async (req, res, next) => {
  try {
  const from=String(req.query.from||""),to=String(req.query.to||""),selectedProcessId=req.query.process_id==null||req.query.process_id===""?null:Number(req.query.process_id); if(!isIsoDate(from)||!isIsoDate(to)||from>to)return res.status(400).json({success:false,message:"Khoảng thời gian không hợp lệ"}); if(selectedProcessId!==null&&(!Number.isSafeInteger(selectedProcessId)||selectedProcessId<=0))return res.status(400).json({success:false,message:"Công đoạn không hợp lệ"}); if(selectedProcessId!==null){const processScope=getAssignmentScope(req.user,"p.id");const [allowed]=await db.promise().query(`SELECT p.id FROM processes p WHERE p.id=? AND p.status='active' ${processScope.clause} LIMIT 1`,[selectedProcessId,...processScope.params]);if(!allowed.length)return res.status(404).json({success:false,message:"Công đoạn không tồn tại hoặc nằm ngoài phạm vi được phân công"});req.user.__dashboardProcessId=selectedProcessId;}
  const observedGeneration = dashboardCache.generation();
  const readAssignmentKey = async () => {
    if (req.user.role === "admin") return "admin";
    const [assignmentRows] = await db.promise().query("SELECT DISTINCT process_id FROM manager_processes WHERE manager_id = ? ORDER BY process_id", [req.user.id]);
    return JSON.stringify(assignmentRows.map(row => String(row.process_id)));
  };
  const assignmentKey = await readAssignmentKey();
  const cacheKey=`dashboard:${req.user.role}:${req.user.id}:${assignmentKey}:${selectedProcessId||"all"}:${from}:${to}`,cached=dashboardCache.get(cacheKey); if(cached){res.setHeader("X-KTC-Cache","HIT");return res.json(cached)}
    const scope=getScopeSql(req.user),processScope=getAssignmentScope(req.user,"p.id");
    const reportPlanScope=getScopeSql(req.user,"plan_report");
    const machinePlanScope=getAssignmentScope(req.user,"plan_report.process_id");
    const [[processes],[pendingRows],[totalsRows],[processRows],[dailyRows],[shiftRows],[productRows],[planRows]]=await Promise.all([
      db.promise().query(`SELECT p.id,p.process_code,p.process_name FROM processes p WHERE p.status='active' ${processScope.clause} ORDER BY p.process_name`,processScope.params),
      db.promise().query(`SELECT COUNT(*) AS pending_count FROM production_reports_temp r WHERE r.work_date BETWEEN ? AND ? AND r.status IN ('pending','need_fix') ${scope.clause}`,[from,to,...scope.params]),
      db.promise().query(`SELECT COUNT(*) AS approved_count,COALESCE(SUM(r.tt_ok),0) AS total_ok,COALESCE(SUM(r.tt_ng),0) AS total_ng FROM production_reports r WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause}`,[from,to,...scope.params]),
      db.promise().query(`SELECT r.process_id,p.process_code,p.process_name,COUNT(*) AS report_count,COALESCE(SUM(r.tt_ok),0) AS ok,COALESCE(SUM(r.tt_ng),0) AS ng FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause} GROUP BY r.process_id,p.process_code,p.process_name ORDER BY p.process_name`,[from,to,...scope.params]),
      db.promise().query(`SELECT DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,COUNT(*) AS report_count,COALESCE(SUM(r.tt_ok),0) AS ok,COALESCE(SUM(r.tt_ng),0) AS ng FROM production_reports r WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause} GROUP BY r.work_date ORDER BY r.work_date`,[from,to,...scope.params]),
      db.promise().query(`SELECT COALESCE(NULLIF(TRIM(r.shift),''),'Chưa xác định') AS shift,COUNT(*) AS report_count,COALESCE(SUM(r.tt_ok),0) AS ok,COALESCE(SUM(r.tt_ng),0) AS ng FROM production_reports r WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause} GROUP BY COALESCE(NULLIF(TRIM(r.shift),''),'Chưa xác định') ORDER BY shift`,[from,to,...scope.params]),
      db.promise().query(`SELECT TRIM(ml.product_code) AS product_code,COALESCE(SUM(ml.counted_output),0) AS quantity,CASE WHEN COUNT(CASE WHEN r.process_id IN (1,2) AND ml.maximum_output IS NULL THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(ml.maximum_output),0) END AS planned_quantity,COALESCE(SUM(ml.ok_quantity),0) AS ok,COALESCE(SUM(ml.ng_quantity),0) AS ng,COUNT(DISTINCT r.id) AS report_count FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} AND ml.product_code IS NOT NULL AND TRIM(ml.product_code)<>'' ${scope.clause} GROUP BY TRIM(ml.product_code) ORDER BY quantity DESC,product_code ASC LIMIT 8`,[from,to,...scope.params]),
      db.promise().query(`SELECT r.process_id,COALESCE(SUM(CASE WHEN (UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) THEN COALESCE(ml.planned_quantity,0) WHEN COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0 THEN r.standard_output*r.actual_time*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE 0 END),0) AS planned_quantity,COALESCE(SUM(CASE WHEN (UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) THEN COALESCE(ml.machine_hours,0) ELSE COALESCE(r.actual_time,0) END),0)*60 AS planned_minutes,COUNT(CASE WHEN ((UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) AND COALESCE(ml.plan_line_count,0)>0) OR ((UPPER(COALESCE(r.operation_mode,''))<>'MACHINE' AND NOT (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0)) AND COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0) THEN 1 END) AS plan_count FROM production_reports r LEFT JOIN (SELECT report_id,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0) ELSE 0 END) AS planned_quantity,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS machine_hours,COUNT(CASE WHEN COALESCE(machine_time_hours,0)>0 AND COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0)>0 THEN 1 END) AS plan_line_count FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${officialReportSql("plan_report")} ${reportPlanScope.clause}) GROUP BY report_id) ml ON ml.report_id=r.id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause} GROUP BY r.process_id`,[from,to,...reportPlanScope.params,from,to,...scope.params])
    ]);
    // Preserve the existing report-line product_summary contract for worker
    // participation. Physical event output is a separate event-unique view;
    // never add these two independent accounting dimensions together.
    const physicalProductScope=getMachineQueryScope(req.user,"e",selectedProcessId);
    const [physicalProductRows]=await db.promise().query(
      `SELECT TRIM(e.product_code) AS product_code,COUNT(*) AS event_count,
              CASE WHEN COUNT(*)>COUNT(e.physical_counted_output) THEN NULL ELSE SUM(e.physical_counted_output) END AS quantity,
              CASE WHEN COUNT(*)>COUNT(e.maximum_output) THEN NULL ELSE SUM(e.maximum_output) END AS planned_quantity,
              CASE WHEN COUNT(*)>COUNT(e.physical_ok_quantity) THEN NULL ELSE SUM(e.physical_ok_quantity) END AS ok,
              CASE WHEN COUNT(*)>COUNT(e.physical_ng_quantity) THEN NULL ELSE SUM(e.physical_ng_quantity) END AS ng
         FROM machine_production_events e
        WHERE e.status='approved' AND e.work_date BETWEEN ? AND ?
          AND e.product_code IS NOT NULL AND TRIM(e.product_code)<>''
          ${physicalProductScope.clause}
        GROUP BY TRIM(e.product_code) ORDER BY quantity DESC,product_code ASC`,
      [from,to,...physicalProductScope.params]
    );
    const machineScope=getAssignmentScope(req.user,"r.process_id");
    const eventScope=getMachineQueryScope(req.user,"e",selectedProcessId);
    const legacyMachineScope=getMachineQueryScope(req.user,"r",selectedProcessId);
    const [[[machineTotals]],[[workerTotals]],[workerRows],[machineRows],[machinePlanRows]]=await Promise.all([
      db.promise().query(`SELECT COUNT(DISTINCT e.machine_id) AS machine_count,COUNT(*) AS machine_line_count,CASE WHEN COUNT(*)>COUNT(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END) THEN NULL ELSE COALESCE(SUM(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END),0) END AS total_machine_hours,CASE WHEN COUNT(*)>COUNT(e.machine_time_hours) THEN NULL ELSE COALESCE(SUM(e.machine_time_hours),0) END AS gross_machine_hours,CASE WHEN COUNT(CASE WHEN e.process_id=1 AND (e.physical_deduction_hours IS NULL OR e.physical_deduction_hours<0 OR e.machine_time_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours) THEN 1 END)>0 THEN NULL ELSE COALESCE(SUM(CASE WHEN e.process_id=1 THEN e.physical_deduction_hours ELSE 0 END),0) END AS physical_deduction_hours,CASE WHEN COUNT(*)=0 OR COUNT(*)>COUNT(e.maximum_output) THEN NULL ELSE SUM(e.maximum_output) END AS maximum_output,CASE WHEN COUNT(*)=0 OR COUNT(*)>COUNT(e.physical_counted_output) THEN NULL ELSE SUM(e.physical_counted_output) END AS counted_output,CASE WHEN COUNT(*)=0 OR COUNT(*)>COUNT(e.physical_ok_quantity) THEN NULL ELSE SUM(e.physical_ok_quantity) END AS machine_ok,CASE WHEN COUNT(*)=0 OR COUNT(*)>COUNT(e.physical_ng_quantity) THEN NULL ELSE SUM(e.physical_ng_quantity) END AS machine_ng FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause}`,[from,to,...eventScope.params]),
      db.promise().query(`SELECT COUNT(DISTINCT r.worker_id) AS worker_count,${gcWorkerHoursAggregateSql()} AS actual_worker_hours,COALESCE(SUM(x.earned_standard_hours),0) AS earned_standard_hours FROM production_reports r JOIN processes p ON p.id=r.process_id LEFT JOIN (SELECT report_id,SUM(earned_standard_hours) AS earned_standard_hours,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS worker_hours FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${officialReportSql("plan_report")} ${machinePlanScope.clause}) GROUP BY report_id) x ON x.report_id=r.id ${gcWorkerGroupJoin} WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${machineScope.clause}`,[from,to,...machinePlanScope.params,from,to,...machineScope.params]),
      db.promise().query(`SELECT r.worker_id,w.worker_code,u.full_name,COUNT(*) AS report_count,COALESCE(SUM(r.tt_ok+r.tt_ng),0) AS actual_output,COALESCE(SUM(CASE WHEN UPPER(COALESCE(r.operation_mode,''))='MACHINE' OR (COALESCE(r.actual_time,0)<=0 AND COALESCE(ml.plan_line_count,0)>0) THEN COALESCE(ml.planned_quantity,0) WHEN COALESCE(r.standard_output,0)>0 AND COALESCE(r.actual_time,0)>0 THEN r.standard_output*r.actual_time*LEAST(100,GREATEST(0,COALESCE(r.training_percent_snapshot,100)))/100 ELSE 0 END),0) AS planned_output,${gcWorkerHoursAggregateSql()} AS worker_hours FROM production_reports r JOIN processes p ON p.id=r.process_id JOIN workers w ON w.id=r.worker_id JOIN users u ON u.id=w.user_id LEFT JOIN (SELECT report_id,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0) ELSE 0 END) AS planned_quantity,SUM(CASE WHEN COALESCE(machine_time_hours,0)>0 THEN machine_time_hours ELSE 0 END) AS worker_hours,COUNT(CASE WHEN COALESCE(machine_time_hours,0)>0 AND COALESCE(NULLIF(GREATEST(0,COALESCE(maximum_output,0)),0),NULLIF(GREATEST(0,COALESCE(standard_output,0)),0)*machine_time_hours,0)>0 THEN 1 END) AS plan_line_count FROM production_report_machine_lines WHERE EXISTS (SELECT 1 FROM production_reports plan_report WHERE plan_report.id=production_report_machine_lines.report_id AND plan_report.work_date BETWEEN ? AND ? ${officialReportSql("plan_report")} ${reportPlanScope.clause}) GROUP BY report_id) ml ON ml.report_id=r.id ${gcWorkerGroupJoin} WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause} GROUP BY r.worker_id,w.worker_code,u.full_name ORDER BY actual_output DESC,w.worker_code ASC`,[from,to,...reportPlanScope.params,from,to,...scope.params]),
      db.promise().query(`SELECT z.source_type,z.machine_id,z.machine_code,SUM(z.run_count) AS run_count,CASE WHEN COUNT(*)>COUNT(z.machine_hours) THEN NULL ELSE SUM(z.machine_hours) END AS machine_hours,CASE WHEN COUNT(*)>COUNT(z.maximum_output) THEN NULL ELSE SUM(z.maximum_output) END AS maximum_output,CASE WHEN COUNT(*)>COUNT(z.counted_output) THEN NULL ELSE SUM(z.counted_output) END AS counted_output,CASE WHEN COUNT(*)>COUNT(z.ok) THEN NULL ELSE SUM(z.ok) END AS ok,CASE WHEN COUNT(*)>COUNT(z.ng) THEN NULL ELSE SUM(z.ng) END AS ng FROM (SELECT 'PHYSICAL_EVENT' AS source_type,e.machine_id,e.machine_code,COUNT(*) run_count,CASE WHEN COUNT(*)>COUNT(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END) THEN NULL ELSE COALESCE(SUM(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END),0) END machine_hours,CASE WHEN COUNT(*)>COUNT(e.maximum_output) THEN NULL ELSE SUM(e.maximum_output) END maximum_output,CASE WHEN COUNT(*)>COUNT(e.physical_counted_output) THEN NULL ELSE SUM(e.physical_counted_output) END counted_output,CASE WHEN COUNT(*)>COUNT(e.physical_ok_quantity) THEN NULL ELSE SUM(e.physical_ok_quantity) END ok,CASE WHEN COUNT(*)>COUNT(e.physical_ng_quantity) THEN NULL ELSE SUM(e.physical_ng_quantity) END ng FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause} GROUP BY e.machine_id,e.machine_code UNION ALL SELECT 'LEGACY_UNLINKED' AS source_type,ml.machine_id,ml.machine_code,COUNT(*) run_count,CASE WHEN COUNT(*)>COUNT(CASE WHEN r.process_id=2 THEN ml.actual_time_hours ELSE ml.machine_time_hours END) THEN NULL ELSE SUM(CASE WHEN r.process_id=2 THEN ml.actual_time_hours ELSE ml.machine_time_hours END) END machine_hours,CASE WHEN COUNT(*)>COUNT(ml.maximum_output) THEN NULL ELSE SUM(ml.maximum_output) END maximum_output,CASE WHEN COUNT(*)>COUNT(ml.counted_output) THEN NULL ELSE SUM(ml.counted_output) END counted_output,CASE WHEN COUNT(*)>COUNT(ml.ok_quantity) THEN NULL ELSE SUM(ml.ok_quantity) END ok,CASE WHEN COUNT(*)>COUNT(ml.ng_quantity) THEN NULL ELSE SUM(ml.ng_quantity) END ng FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} AND ml.machine_event_id IS NULL ${legacyMachineScope.clause} GROUP BY ml.machine_id,ml.machine_code) z GROUP BY z.machine_id,z.machine_code,z.source_type ORDER BY z.machine_code,z.source_type`,[from,to,...eventScope.params,from,to,...legacyMachineScope.params]),
      db.promise().query(`SELECT z.machine_id,COALESCE(MAX(z.machine_code),MAX(m.machine_code),MAX(m.machine_name),CAST(z.machine_id AS CHAR)) AS machine_code,CASE WHEN COUNT(*)>COUNT(z.planned_quantity) THEN NULL ELSE SUM(z.planned_quantity) END planned_quantity,CASE WHEN COUNT(*)>COUNT(z.planned_minutes) THEN NULL ELSE SUM(z.planned_minutes) END planned_minutes,SUM(z.plan_count) plan_count FROM (SELECT e.machine_id,e.machine_code,CASE WHEN COUNT(*)>COUNT(e.maximum_output) THEN NULL ELSE SUM(e.maximum_output) END planned_quantity,(CASE WHEN COUNT(*)>COUNT(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END) THEN NULL ELSE COALESCE(SUM(CASE WHEN e.process_id=1 THEN CASE WHEN e.machine_time_hours IS NULL OR e.machine_time_hours<0 OR e.physical_deduction_hours IS NULL OR e.physical_deduction_hours>e.machine_time_hours OR e.physical_deduction_hours<0 THEN NULL ELSE e.machine_time_hours-e.physical_deduction_hours END ELSE e.machine_time_hours END),0) END)*60 planned_minutes,COUNT(*) plan_count FROM machine_production_events e WHERE e.status='approved' AND e.work_date BETWEEN ? AND ? ${eventScope.clause} GROUP BY e.machine_id,e.machine_code UNION ALL SELECT ml.machine_id,ml.machine_code,CASE WHEN COUNT(*)>COUNT(ml.maximum_output) THEN NULL ELSE SUM(ml.maximum_output) END planned_quantity,CASE WHEN COUNT(*)>COUNT(CASE WHEN r.process_id=2 THEN ml.actual_time_hours ELSE ml.machine_time_hours END) THEN NULL ELSE SUM(CASE WHEN r.process_id=2 THEN ml.actual_time_hours ELSE ml.machine_time_hours END)*60 END planned_minutes,COUNT(*) plan_count FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} AND ml.machine_event_id IS NULL ${legacyMachineScope.clause} GROUP BY ml.machine_id,ml.machine_code) z LEFT JOIN machines m ON m.id=z.machine_id GROUP BY z.machine_id ORDER BY machine_code`,[from,to,...eventScope.params,from,to,...legacyMachineScope.params])
    ]);
    // Physical product output is event-unique; missing snapshots stay unknown.
    // This field is intentionally distinct from the legacy report-line product summary.
    const physicalProductSummary=physicalProductRows.map(r=>({
      product_code:String(r.product_code||'').trim(),
      event_count:mapNumber(r.event_count),
      quantity:nullableNumber(r.quantity),
      planned_quantity:nullableNumber(r.planned_quantity),
      ok:nullableNumber(r.ok),ng:nullableNumber(r.ng)
    }));
    // Rebuild legacy hours across all scoped processes, retaining the original
    // MAI/non-GC projection and using physical accounting only for GC.
    const [legacyLines]=await db.promise().query(`SELECT ml.*,r.process_id AS accounting_process_id,r.operation_mode AS accounting_mode FROM production_report_machine_lines ml JOIN production_reports r ON r.id=ml.report_id WHERE r.work_date BETWEEN ? AND ? ${officialReportSql("r")} AND ml.machine_event_id IS NULL ${legacyMachineScope.clause}`,[from,to,...legacyMachineScope.params]);
    const legacyHours=new Map();
    const gcMachineIds=new Set();
    for(const line of legacyLines){
      const key=JSON.stringify([String(line.machine_id),line.machine_code]);
      const gc=Number(line.accounting_process_id)===1;
      if(gc)gcMachineIds.add(String(line.machine_id));
      // Approved line snapshots are authoritative here. Do not promote
      // worker-level report deductions into physical deductions.
      const hours=gc
        ?buildGiaCongMachineAccounting({operation_mode:line.accounting_mode,machineLines:[line]},new Map()).netHours
        :nullableNumber(Number(line.accounting_process_id)===2?line.actual_time_hours:line.machine_time_hours);
      const prior=legacyHours.has(key)?legacyHours.get(key):0;
      legacyHours.set(key,prior===null||hours===null?null:prior+hours);
    }
    for(const row of machineRows){
      if(row.source_type!=='LEGACY_UNLINKED'||!gcMachineIds.has(String(row.machine_id)))continue;
      const key=JSON.stringify([String(row.machine_id),row.machine_code]);
      row.machine_hours=legacyHours.has(key)?legacyHours.get(key):null;
    }
    for(const row of machinePlanRows){
      const id=String(row.machine_id);
      if(!gcMachineIds.has(id))continue;
      const parts=machineRows.filter(part=>String(part.machine_id)===id);
      row.planned_minutes=!parts.length||parts.some(part=>part.machine_hours==null)?null:parts.reduce((sum,part)=>sum+Number(part.machine_hours),0)*60;
    }
    const totals=totalsRows[0]||{},totalOk=mapNumber(totals.total_ok),totalNg=mapNumber(totals.total_ng),total=totalOk+totalNg;
    const payload={success:true,data:{from,to,pending_count:mapNumber(pendingRows[0]?.pending_count),approved_count:mapNumber(totals.approved_count),total_ok:totalOk,total_ng:totalNg,ng_rate:total>0?totalNg/total*100:0,processes,process_summary:processRows.map(r=>({process_id:Number(r.process_id),process_code:r.process_code,process_name:r.process_name,report_count:mapNumber(r.report_count),ok:mapNumber(r.ok),ng:mapNumber(r.ng)})),plan_summary:planRows.map(r=>({process_id:Number(r.process_id),planned_quantity:mapNumber(r.planned_quantity),planned_minutes:mapNumber(r.planned_minutes),plan_count:mapNumber(r.plan_count)})),shift_summary:shiftRows.map(r=>({shift:r.shift,report_count:mapNumber(r.report_count),ok:mapNumber(r.ok),ng:mapNumber(r.ng)})),daily_summary:dailyRows.map(r=>({work_date:r.work_date,report_count:mapNumber(r.report_count),ok:mapNumber(r.ok),ng:mapNumber(r.ng)})),product_summary:productRows.map(r=>({product_code:String(r.product_code||"").trim(),quantity:mapNumber(r.quantity),planned_quantity:nullableNumber(r.planned_quantity),ok:mapNumber(r.ok),ng:mapNumber(r.ng),report_count:mapNumber(r.report_count)})),machine_performance:{machine_count:mapNumber(machineTotals?.machine_count),machine_line_count:mapNumber(machineTotals?.machine_line_count),total_machine_hours:nullableNumber(machineTotals?.total_machine_hours),gross_machine_hours:nullableNumber(machineTotals?.gross_machine_hours),physical_deduction_hours:nullableNumber(machineTotals?.physical_deduction_hours),net_machine_hours:nullableNumber(machineTotals?.total_machine_hours),maximum_output:nullableNumber(machineTotals?.maximum_output),counted_output:nullableNumber(machineTotals?.counted_output),total_ok:nullableNumber(machineTotals?.machine_ok),total_ng:nullableNumber(machineTotals?.machine_ng),efficiency_percent:machineTotals?.maximum_output==null||machineTotals?.counted_output==null?null:mapNumber(machineTotals?.maximum_output)>0?mapNumber(machineTotals?.counted_output)/mapNumber(machineTotals?.maximum_output)*100:0},worker_performance:{worker_count:mapNumber(workerTotals?.worker_count),actual_worker_hours:nullableNumber(workerTotals?.actual_worker_hours),earned_standard_hours:mapNumber(workerTotals?.earned_standard_hours),efficiency_percent:workerTotals?.actual_worker_hours==null?null:mapNumber(workerTotals?.actual_worker_hours)>0?mapNumber(workerTotals?.earned_standard_hours)/mapNumber(workerTotals?.actual_worker_hours)*100:0},worker_summary:workerRows.map(r=>({worker_id:Number(r.worker_id),worker_code:r.worker_code,full_name:r.full_name,report_count:mapNumber(r.report_count),actual_output:mapNumber(r.actual_output),planned_output:mapNumber(r.planned_output),worker_hours:nullableNumber(r.worker_hours),completion_percent:mapNumber(r.planned_output)>0?mapNumber(r.actual_output)/mapNumber(r.planned_output)*100:0})),machine_summary:machineRows.map(r=>({source_type:r.source_type,machine_id:Number(r.machine_id),machine_code:r.machine_code,run_count:mapNumber(r.run_count),machine_hours:nullableNumber(r.machine_hours),maximum_output:nullableNumber(r.maximum_output),counted_output:nullableNumber(r.counted_output),ok:nullableNumber(r.ok),ng:nullableNumber(r.ng),efficiency_percent:r.maximum_output==null||r.counted_output==null?null:mapNumber(r.maximum_output)>0?mapNumber(r.counted_output)/mapNumber(r.maximum_output)*100:0})),machine_plan_summary:machinePlanRows.map(r=>({machine_id:Number(r.machine_id),machine_code:String(r.machine_code||r.machine_id),planned_quantity:nullableNumber(r.planned_quantity),planned_minutes:nullableNumber(r.planned_minutes),plan_count:mapNumber(r.plan_count)}))}};
    payload.data.physical_product_summary=physicalProductSummary;
    // SX3 score is unavailable, independently of its operational completion ratio.
    const [sx3Rows] = await db.promise().query(`SELECT r.id,r.worker_id,w.worker_code,p.process_code,r.process_id,r.status,r.shift,DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,r.actual_time,r.total_time,r.deduction_time,r.standard_output,r.training_percent_snapshot,r.actual_output,r.tt_ok,r.tt_ng FROM production_reports r JOIN processes p ON p.id=r.process_id JOIN workers w ON w.id=r.worker_id WHERE UPPER(TRIM(p.process_code))='SX3' AND r.work_date BETWEEN ? AND ? ${officialReportSql('r')} ${scope.clause}`,[from,to,...scope.params]);
    payload.data.sx3_monthly_summary=buildSx3MonthlySummaries(sx3Rows);
    maskUnknownQuantities(payload.data, sx3Rows, (row, field) => validProcessQuantity(row[field], "SX3"));
    // Reuse approved monthly worker summaries sourced from the same scoped reports.
    // Keep SX3 and GC in their existing independent accounting services.
    const [monthlyWorkerRows] = await db.promise().query(`SELECT r.*,p.process_code,w.worker_code
      FROM production_reports r
      JOIN processes p ON p.id=r.process_id
      JOIN workers w ON w.id=r.worker_id
      WHERE UPPER(p.process_code) IN ('MAI','DO','K1','K2','CAN','EP','XLBV')
        AND r.work_date BETWEEN ? AND ?
        ${officialReportSql("r")} ${scope.clause}`,[from,to,...scope.params]);
    payload.data.mai_do_monthly_summary=buildMaiDoMonthlySummaries(monthlyWorkerRows);
    payload.data.inspection_monthly_summary=buildInspectionMonthlySummaries(monthlyWorkerRows);
    payload.data.common_process_monthly_summary=buildCommonProcessMonthlySummaries(monthlyWorkerRows);
    // Expose independent GC monthly facts without replacing attendance-group KPIs.
    const [gcRows] = await db.promise().query(`SELECT r.*,DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,w.worker_code,p.process_code, ${gcMonthlyWorkerProjection('r')} FROM production_reports r JOIN processes p ON p.id=r.process_id JOIN workers w ON w.id=r.worker_id ${gcWorkerGroupJoin} WHERE UPPER(p.process_code)='GC' AND r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${scope.clause}`,[from,to,...scope.params]);
    const {gcMachineReports,machineEventsById}=await loadGcMonthlyMachineAccounting(db,gcRows);
    payload.data.gc_monthly_summary=buildGcMonthlyScoreSummaries(gcRows);
    payload.data.gc_machine_monthly_summary=buildGcMachineMonthlySummaries(gcMachineReports,machineEventsById);
    const gcMonths=payload.data.gc_monthly_summary;
    const sumGc=(items,key)=>items.length===0||items.some(item=>item[key]==null||!Number.isFinite(Number(item[key])))?null:items.reduce((n,item)=>n+Number(item[key]),0);
    for(const item of payload.data.plan_summary){
      const scoped=gcRows.filter(row=>Number(row.process_id)===item.process_id);
      if(!scoped.length)continue;
      const months=buildGcMonthlyScoreSummaries(scoped);
      const covered=months.reduce((n,row)=>n+Number(row.report_count||0),0)===scoped.length;
      item.planned_quantity=covered?sumGc(months,'planned_output'):null;
      // Preserve the existing machine-line-aware planned minutes projection.
    }
    // Replace legacy GC SQL rollups with canonical per-process monthly facts.
    // Mixed workers combine independently validated process summaries only.
    const gcByWorker=new Map();
    for(const row of gcMonths){
      const id=Number(row.worker_id);
      if(!gcByWorker.has(id))gcByWorker.set(id,[]);
      gcByWorker.get(id).push(row);
    }
    const gcReportCounts=new Map();
    const seenGcReportIds=new Set();
    for(const row of gcRows){
      const id=Number(row.id),workerId=Number(row.worker_id);
      if(!Number.isSafeInteger(id)||id<=0||seenGcReportIds.has(id))continue;
      seenGcReportIds.add(id);
      gcReportCounts.set(workerId,(gcReportCounts.get(workerId)||0)+1);
    }
    for(const item of payload.data.worker_summary){
      const gcCount=gcReportCounts.get(Number(item.worker_id))||0;
      if(!gcCount)continue;
      // A GC report can lack a valid monthly date/identity and therefore
      // have no canonical month. Never leave its legacy SQL KPI visible.
      const months=gcByWorker.get(Number(item.worker_id))||[];
      const mixed=Number(item.report_count)>gcCount;
      // Monthly summaries retain process identity, so combine their saved
      // worker output and plans without subtracting legacy SQL aggregates.
      const nonGcMonths=[...payload.data.mai_do_monthly_summary,
        ...payload.data.inspection_monthly_summary,
        ...payload.data.common_process_monthly_summary,
        ...payload.data.sx3_monthly_summary]
        .filter(row=>Number(row.worker_id)===Number(item.worker_id));
      const allMonths=[...months,...nonGcMonths];
      const covered=allMonths.reduce((n,row)=>n+Number(row.report_count||0),0)
        ===Number(item.report_count);
      item.actual_output=covered?sumGc(allMonths,'actual_output'):null;
      item.planned_output=covered?sumGc(allMonths,'planned_output'):null;
      item.completion_percent=item.actual_output===null||!(item.planned_output>0)
        ?null:item.actual_output/item.planned_output*100;
      // Score tiers are process-specific; never invent a cross-process score.
      item.score=!covered||mixed||months.length!==1?null:months[0].score;
      item.gc_source=!covered?'MIXED_PROCESS_INCOMPLETE':mixed
        ?'MIXED_PROCESS_MONTHLY_CANONICAL':'GC_MONTHLY_CANONICAL';
    }
    // MAI/DO and inspection worker plans are canonical net-hour/training
    // snapshots, not the legacy machine-capacity SQL rollup.
    const canonicalWorkerMonths=[...payload.data.mai_do_monthly_summary,
      ...payload.data.inspection_monthly_summary];
    const canonicalWorkerIds=new Set(monthlyWorkerRows.filter(row=>
      ['MAI','DO','K1','K2'].includes(String(row.process_code||'').trim().toUpperCase()))
      .map(row=>Number(row.worker_id)));
    for(const item of payload.data.worker_summary){
      if(item.gc_source||!canonicalWorkerIds.has(Number(item.worker_id)))continue;
      const months=canonicalWorkerMonths.filter(row=>Number(row.worker_id)===Number(item.worker_id));
      const covered=months.reduce((sum,row)=>sum+row.report_count,0)===Number(item.report_count);
      item.actual_output=covered?sumGc(months,'actual_output'):null;
      item.planned_output=covered?sumGc(months,'planned_output'):null;
      item.worker_hours=covered?sumGc(months,'actual_time'):null;
      item.completion_percent=item.actual_output===null||!(item.planned_output>0)?null:item.actual_output/item.planned_output*100;
      item.score=covered&&months.length===1?months[0].score:null;
    }
    for(const item of payload.data.plan_summary){
      const rows=monthlyWorkerRows.filter(row=>Number(row.process_id)===item.process_id &&
        ['MAI','DO','K1','K2'].includes(String(row.process_code||'').trim().toUpperCase()));
      if(!rows.length)continue;
      const months=[...buildMaiDoMonthlySummaries(rows),...buildInspectionMonthlySummaries(rows)];
      const covered=months.reduce((sum,row)=>sum+row.report_count,0)===rows.length;
      item.planned_quantity=covered?sumGc(months,'planned_output'):null;
      if(rows.every(row=>['MAI','K2'].includes(String(row.process_code||'').trim().toUpperCase()))){
        const hours=covered?sumGc(months,'actual_time'):null;
        item.planned_minutes=hours===null?null:hours*60;
        const plans=rows.map(row=>(String(row.process_code||'').trim().toUpperCase()==='MAI'?buildMaiDoMonthlySummaries([row]):buildInspectionMonthlySummaries([row]))[0]?.planned_output ?? null);
        item.plan_count=covered&&plans.every(value=>value!==null)?plans.filter(value=>value>0).length:null;
      }
    }
    // Worker performance has assignment-wide scope, unlike the selected-process summaries.
    // Reuse the K2 monthly hour contract for that exact scope; never infer labor from machine hours.
    const [performanceK2Rows]=await db.promise().query(`SELECT r.*,p.process_code FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE UPPER(TRIM(p.process_code))='K2' AND r.work_date BETWEEN ? AND ? ${officialReportSql("r")} ${machineScope.clause}`,[from,to,...machineScope.params]);
    if(performanceK2Rows.length){
      const months=buildInspectionMonthlySummaries(performanceK2Rows);
      const covered=months.reduce((sum,row)=>sum+row.report_count,0)===performanceK2Rows.length;
      const hours=covered?sumGc(months,'actual_time'):null;
      const performance=payload.data.worker_performance;
      // The SQL denominator already includes saved K2 actual_time. Only mask
      // an incomplete denominator; do not change the earned-hours numerator.
      if(hours===null){
        performance.actual_worker_hours=null;
        performance.efficiency_percent=null;
      }
    }
    // SX3 has its own approved monthly target/quantity contract and no score.
    // The legacy worker_summary SQL cannot represent its null/unknown values.
    // Reconcile SX3-only workers; leave mixed non-GC workers untouched until
    // every process in their scope has a canonical worker-month projection.
    const sx3ByWorker=new Map();
    const sx3WorkerIds=new Set(sx3Rows.map(row=>Number(row.worker_id)));
    for(const row of payload.data.sx3_monthly_summary){
      const id=Number(row.worker_id);
      if(!sx3ByWorker.has(id))sx3ByWorker.set(id,[]);
      sx3ByWorker.get(id).push(row);
    }
    for(const item of payload.data.worker_summary){
      if(item.gc_source)continue;
      const months=sx3ByWorker.get(Number(item.worker_id));
      if(!sx3WorkerIds.has(Number(item.worker_id)))continue;
      const count=(months||[]).reduce((n,row)=>n+Number(row.report_count||0),0);
      if(!months?.length || count!==Number(item.report_count)) {
        // Mixed non-GC workers are not represented by SX3-only monthly rows.
        // Do not publish an unrelated legacy SQL target/output as an SX3 KPI.
        item.actual_output=null;
        item.planned_output=null;
        item.completion_percent=null;
        item.score=null;
        item.sx3_source='MIXED_PROCESS_INCOMPLETE';
        continue;
      }
      item.actual_output=sumGc(months,'actual_output');
      item.planned_output=sumGc(months,'planned_output');
      item.completion_percent=item.actual_output===null||!(item.planned_output>0)
        ?null:item.actual_output/item.planned_output*100;
      item.score=null;
      item.sx3_source='SX3_MONTHLY_CANONICAL';
    }
    const selectedCode=String(processes.find(p=>Number(p.id)===selectedProcessId)?.process_code||"").trim().toUpperCase();
    // Use the same approved, scoped and split-parent-filtered rows as other dashboard KPIs.
    if(selectedCode==='XLBV'||selectedProcessId===null){
      const [xlbvRows]=await db.promise().query(`SELECT r.id,r.worker_id,r.process_id,r.product_name,r.shift,DATE_FORMAT(r.work_date,'%Y-%m-%d') AS work_date,r.actual_time,r.standard_output,r.training_percent_snapshot,r.actual_output,r.tt_ok,r.tt_ng,r.extra_data FROM production_reports r JOIN processes p ON p.id=r.process_id WHERE UPPER(TRIM(p.process_code))='XLBV' AND r.work_date BETWEEN ? AND ? ${officialReportSql('r')} ${scope.clause}`,[from,to,...scope.params]);
      const groups=new Map();
      for(const row of Array.from(new Map(xlbvRows.map(r=>[String(r.id),r])).values())){const month=String(row.work_date instanceof Date?row.work_date.toISOString():row.work_date).slice(0,7);const key=String(row.worker_id)+':'+month;if(!groups.has(key))groups.set(key,{worker_id:Number(row.worker_id),month,rows:[]});groups.get(key).rows.push(row);}
      const unique=Array.from(new Map(xlbvRows.map(r=>[String(r.id),r])).values());
      payload.data.xlbv_summary=summarizeSaved(unique);
      maskUnknownQuantities(payload.data, unique, (row, field) => {
        const mapping = savedMapping(row);
        return mapping != null && mapping[field === "tt_ok" ? "ok" : "ng"] !== null;
      });
      for(const item of payload.data.plan_summary){const rows=unique.filter(r=>Number(r.process_id)===item.process_id);if(!rows.length)continue;const m=summarizeSaved(rows);item.planned_quantity=m.E4;if(m.unresolvedCount){item.planned_minutes=null;item.plan_count=null;}}
      for(const item of payload.data.worker_summary){
        // XLBV workbook scoring applies only to a worker whose selected
        // report scope consists entirely of XLBV. Never overwrite canonical
        // mixed GC/non-GC output, plan or completion with an XLBV-only ratio.
        const rows=unique.filter(r=>Number(r.worker_id)===item.worker_id);
        if(!rows.length||item.gc_source)continue;
        if(rows.length!==Number(item.report_count)){
          // The legacy SQL aggregate is not a verified cross-process XLBV workbook result.
          item.planned_output=null;
          item.actual_output=null;
          item.completion_percent=null;
          item.score=null;
          item.xlbv_source='MIXED_PROCESS_INCOMPLETE';
          continue;
        }
        const m=summarizeSaved(rows);
        item.planned_output=m.E4;
        item.actual_output=m.F4;
        item.completion_percent=m.G4===null?null:m.G4*100;
        item.score=m.H4;
      }
      if(selectedCode==='XLBV'&&Array.isArray(payload.data.product_summary)){for(const item of payload.data.product_summary){const rows=unique.filter(r=>String(r.product_name||'').trim()===item.product_code);if(rows.length)item.planned_quantity=summarizeSaved(rows).E4;}}
      payload.data.xlbv_monthly_summary=Array.from(groups.values(),g=>({worker_id:g.worker_id,month:g.month,...summarizeSaved(g.rows)}));
    }
    if (await readAssignmentKey() !== assignmentKey) return res.status(409).json({success:false,message:"Phạm vi công đoạn đã thay đổi, vui lòng tải lại"});
    dashboardCache.publish(cacheKey,payload,observedGeneration);res.setHeader("X-KTC-Cache","MISS");return res.json(payload);
  }catch(error){return next(error)}
};
