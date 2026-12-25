const db = require("../config/db");
function createReviewModel(executor = db.promise()) {

async function findLegacyReports(normalized) {
  const placeholders = normalized.map(() => "?").join(",");
  return executor.query(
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
        AND COALESCE(CAST(t.extra_data AS CHAR), '') NOT LIKE '%"xlbv_mapping_v1"%'
        AND t.status IN ('pending','need_fix')
        AND NOT EXISTS (SELECT 1 FROM production_temp_machine_lines ml WHERE ml.temp_report_id=t.id)`, normalized);
}

async function findActiveMachines(processId, machineCode) {
  return executor.query(`SELECT id,machine_code,gc_work_type FROM machines WHERE process_id=? AND status='active' AND UPPER(TRIM(machine_code))=UPPER(TRIM(?)) LIMIT 2`, [processId, machineCode]);
}

async function insertLegacyMachineLine(params) {
  return executor.query(
        `INSERT INTO production_temp_machine_lines
         (temp_report_id,machine_event_id,machine_id,machine_code,product_standard_id,
          standard_version_id,machine_standard_id,product_code,machine_time_hours,
          standard_output,standard_time_seconds,standard_source,
          ok_quantity,ng_quantity,maximum_output,counted_output,earned_standard_hours,
          defects_json,sort_order)
         SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?
         WHERE EXISTS (
           SELECT 1 FROM production_reports_temp r
           JOIN processes p ON p.id=r.process_id
           WHERE r.id=?
             AND r.status IN ('pending','need_fix')
             AND UPPER(COALESCE(r.operation_mode,''))='MACHINE'
             AND UPPER(TRIM(p.process_code)) NOT IN ('CVK','XLBV','SX3')
             AND COALESCE(CAST(r.extra_data AS CHAR),'') NOT LIKE '%"xlbv_mapping_v1"%'
             AND NOT EXISTS (
               SELECT 1 FROM production_temp_machine_lines existing
               WHERE existing.temp_report_id=r.id
             )
         )`,
        [...params, params[0]]);
}

async function repairMachineLineReferences(ids) {
  const placeholders = ids.map(() => "?").join(",");
  // Resolve only unambiguous active machines in one joined UPDATE. The previous
  // implementation performed SELECT + UPDATE for every line, exhausting Worker
  // subrequests when a report contained multiple machine lines.
  return executor.query(
    `UPDATE production_temp_machine_lines ml
       JOIN production_reports_temp r ON r.id=ml.temp_report_id
       JOIN processes p ON p.id=r.process_id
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
        -- This legacy machine-reference repair is not an XLBV mutation path.
        -- Never rewrite machine attribution for a classified XLBV report,
        -- or for a drifted row still carrying its saved XLBV mapping.
        AND UPPER(TRIM(COALESCE(p.process_code,''))) NOT IN ('XLBV','CVK','SX3')
        AND COALESCE(CAST(r.extra_data AS CHAR), '') NOT LIKE '%"xlbv_mapping_v1"%'
        AND (
          ml.machine_id IS NULL OR ml.machine_id<>m.machine_id
          OR TRIM(COALESCE(ml.machine_code,''))<>TRIM(m.machine_code)
        )`,
    ids,
  );
}

async function findMachineLines(ids) {
  const placeholders = ids.map(() => "?").join(",");
  return executor.query(
    `SELECT ml.id,ml.machine_event_id,ml.machine_id,ml.machine_code,ml.product_code,
            r.process_id,r.work_date,r.shift,r.machine_no,r.product_name,p.process_code
       FROM production_temp_machine_lines ml
       JOIN production_reports_temp r ON r.id=ml.temp_report_id
       JOIN processes p ON p.id=r.process_id
      WHERE r.id IN (${placeholders}) AND r.status IN ('pending','need_fix')
        AND UPPER(COALESCE(r.operation_mode,''))='MACHINE'
        AND UPPER(TRIM(p.process_code))='GC'
        -- A drifted XLBV mapping must never be linked to a GC event.
        AND COALESCE(CAST(r.extra_data AS CHAR), '') NOT LIKE '%"xlbv_mapping_v1"%'`, ids);
}

async function findApprovedEvents(processIds, workDates) {
  return executor.query(
    `SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status
       FROM machine_production_events
      WHERE status='approved'
        AND process_id IN (${processIds.map(() => "?").join(",")})
        AND work_date IN (${workDates.map(() => "?").join(",")})
      ORDER BY id DESC`,
    [...processIds, ...workDates]);
}

async function linkMachineEvents(links) {
  const caseOf = (column) => `CASE id ${links.map(() => "WHEN ? THEN ?").join(" ")} ELSE ${column} END`;
  const params = [];
  const pairs = (valueOf) => { for (const link of links) params.push(link.lineId, valueOf(link)); };
  pairs((l) => l.eventId);
  const eventParams = params.splice(0);
  pairs((l) => l.machineId);
  const machineIdParams = params.splice(0);
  pairs((l) => l.machineCode);
  const machineCodeParams = params.splice(0);
  pairs((l) => l.productCode);
  const productCodeParams = params.splice(0);
  return executor.query(
    `UPDATE production_temp_machine_lines
        SET machine_id=COALESCE(${caseOf("NULL")},machine_id),
            machine_code=COALESCE(NULLIF(TRIM(machine_code),''),${caseOf("NULL")}),
            product_code=COALESCE(NULLIF(TRIM(product_code),''),${caseOf("NULL")}),
            machine_event_id=${caseOf("machine_event_id")}
      WHERE id IN (${links.map(() => "?").join(",")}) AND machine_event_id IS NULL
        -- Re-check the report's saved classification at write time. The
        -- preceding candidate SELECT alone cannot protect against drift.
        AND EXISTS (
          SELECT 1 FROM production_reports_temp r
          JOIN processes p ON p.id=r.process_id
          WHERE r.id=production_temp_machine_lines.temp_report_id
            AND r.status IN ('pending','need_fix')
            AND UPPER(TRIM(p.process_code))='GC'
            AND UPPER(COALESCE(r.operation_mode,''))='MACHINE'
            AND COALESCE(CAST(r.extra_data AS CHAR),'') NOT LIKE '%"xlbv_mapping_v1"%'
        )`,
    [...machineIdParams, ...machineCodeParams, ...productCodeParams, ...eventParams, ...links.map((l) => l.lineId)]);
}

async function findAlreadyApproved(ids) {
  const placeholders = ids.map(() => "?").join(",");
  return executor.query(
    `SELECT id,source_temp_id,work_date FROM production_reports
      WHERE source_temp_id IN (${placeholders})
      ORDER BY source_temp_id,id DESC`, ids);
}

return { findLegacyReports, findActiveMachines, insertLegacyMachineLine, repairMachineLineReferences, findMachineLines, findApprovedEvents, linkMachineEvents, findAlreadyApproved };

}
module.exports = { ...createReviewModel(), createReviewModel };
