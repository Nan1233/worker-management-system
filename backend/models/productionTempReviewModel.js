const db = require("../config/db");

async function findLegacyReports(normalized) {
  const placeholders = normalized.map(() => "?").join(",");
  return db.promise().query(
    `SELECT t.id,t.process_id,t.work_date,t.operation_type,t.operation_mode,t.machine_no,t.product_name,
            t.actual_time,t.standard_output,t.standard_version_id,t.machine_standard_id,
            t.actual_output,t.tt_ok,t.tt_ng,
            UPPER(TRIM(COALESCE(p.process_code,''))) AS process_code,
            t.extra_data
       FROM production_reports_temp t
       LEFT JOIN processes p ON p.id=t.process_id
      WHERE t.id IN (${placeholders})
        AND UPPER(COALESCE(t.operation_mode,''))='MACHINE'
        AND UPPER(TRIM(COALESCE(p.process_code,''))) NOT IN ('CVK','XLBV','SX3')
        AND t.process_id NOT IN (30002,60006)
        AND t.status IN ('pending','need_fix')
        AND NOT EXISTS (SELECT 1 FROM production_temp_machine_lines ml WHERE ml.temp_report_id=t.id)`, normalized);
}

async function findActiveMachines(processId, machineCode) {
  return db.promise().query(`SELECT id,machine_code,gc_work_type FROM machines WHERE process_id=? AND status='active' AND UPPER(TRIM(machine_code))=UPPER(TRIM(?)) LIMIT 2`, [processId, machineCode]);
}

async function insertLegacyMachineLine(params) {
  return db.promise().query(
        `INSERT INTO production_temp_machine_lines
         (temp_report_id,machine_event_id,machine_id,machine_code,product_standard_id,
          standard_version_id,machine_standard_id,product_code,machine_time_hours,
          standard_output,standard_time_seconds,standard_source,
          ok_quantity,ng_quantity,maximum_output,counted_output,earned_standard_hours,
          defects_json,sort_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        params);
}

async function repairMachineLineReferences(ids) {
  const placeholders = ids.map(() => "?").join(",");
  // Resolve only unambiguous active machines in one joined UPDATE. The previous
  // implementation performed SELECT + UPDATE for every line, exhausting Worker
  // subrequests when a report contained multiple machine lines.
  return db.promise().query(
    `UPDATE production_temp_machine_lines ml
       JOIN production_reports_temp r ON r.id=ml.temp_report_id
       JOIN (
         SELECT process_id, UPPER(TRIM(machine_code)) AS normalized_code,
                MIN(id) AS machine_id, MIN(machine_code) AS machine_code
           FROM machines
          WHERE status='active'
          GROUP BY process_id, UPPER(TRIM(machine_code))
         HAVING COUNT(*)=1
       ) m
         ON m.process_id=r.process_id
        AND m.normalized_code=UPPER(TRIM(
          COALESCE(NULLIF(TRIM(ml.machine_code),''), SUBSTRING_INDEX(r.machine_no,',',1))
        ))
      SET ml.machine_id=m.machine_id,
          ml.machine_code=m.machine_code
      WHERE r.id IN (${placeholders})
        AND r.status IN ('pending','need_fix')
        AND (
          ml.machine_id IS NULL OR ml.machine_id<>m.machine_id
          OR TRIM(COALESCE(ml.machine_code,''))<>TRIM(m.machine_code)
        )`,
    ids,
  );
}

async function findAlreadyApproved(ids, reviewerId, isAdmin = false) {
  if (!ids.length) return [[]];
  const placeholders = ids.map(() => "?").join(",");
  const scope = isAdmin ? "" : "AND EXISTS (SELECT 1 FROM manager_processes mp WHERE mp.manager_id=? AND mp.process_id=a.process_id)";
  return db.promise().query(
    `SELECT a.id,a.source_temp_id,a.work_date FROM production_reports a
      JOIN production_reports_temp t ON t.id=a.source_temp_id AND t.status='approved' AND t.process_id=a.process_id
      WHERE a.source_temp_id IN (${placeholders}) AND a.status='approved' ${scope}
      ORDER BY a.source_temp_id,a.id DESC`, isAdmin ? ids : [...ids, reviewerId]);
}

module.exports = { findLegacyReports, findActiveMachines, insertLegacyMachineLine, repairMachineLineReferences, findAlreadyApproved };
