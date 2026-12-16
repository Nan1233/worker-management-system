'use strict';

function query(executor, sql, params) {
  return executor.promise ? executor.promise().query(sql, params) : executor.query(sql, params);
}

async function loadApprovedSnapshot(reportId, executor) {
  const [[reports], [defects], [deductions]] = await Promise.all([
    query(executor, 'SELECT * FROM production_reports WHERE id=? LIMIT 1', [reportId]),
    query(executor, 'SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id', [reportId]),
    query(executor, 'SELECT * FROM production_report_deductions WHERE report_id=? ORDER BY id', [reportId])
  ]);
  if (!reports[0]) return null;
  return { ...reports[0], defects, deductions };
}

async function validateRestoreEventLinks({ snapshot, executor, normalizeDateValue, httpError }) {
  const report = snapshot.report;
  const eventIds = [...new Set(snapshot.machineLines
    .map((entry) => Number(entry?.line?.machine_event_id || 0))
    .filter((id) => Number.isInteger(id) && id > 0))];
  if (!eventIds.length) return true;

  for (const eventId of eventIds.sort((a,b)=>a-b)) {
    const [rows] = await executor.query(
      `SELECT id,process_id,machine_id,machine_code,product_code,work_date,shift,status
         FROM machine_production_events
        WHERE id=? LIMIT 1${Number(report.process_id)===1?' FOR UPDATE':''}`,
      [eventId]
    );
    const event = rows[0];
    if (!event || String(event.status || '').toLowerCase() !== 'approved') {
      throw httpError(422, 'ROLLBACK_EVENT_LINK_INVALID', `Production event #${eventId} không tồn tại hoặc chưa approved`);
    }
    for (const entry of snapshot.machineLines.filter((item) => Number(item?.line?.machine_event_id) === eventId)) {
      const line = entry.line;
      const same = Number(event.process_id) === Number(report.process_id)
        && Number(event.machine_id) === Number(line.machine_id)
        && String(event.machine_code || '') === String(line.machine_code || '')
        && String(event.product_code || '') === String(line.product_code || '')
        && normalizeDateValue(event.work_date) === normalizeDateValue(report.work_date)
        && String(event.shift || '') === String(report.shift || '');
      if (!same) {
        throw httpError(422, 'ROLLBACK_EVENT_LINK_INVALID', `Production event #${eventId} không khớp process/machine/product/work_date/shift của snapshot`);
      }
    }
  }
  return true;
}

async function replaceApprovedChildrenFromSnapshot({ reportId, snapshot, executor, machineLineFields, dbJson, httpError }) {
  const id = Number(reportId);

  await executor.query('DELETE FROM production_report_defects WHERE report_id=?', [id]);
  for (const item of snapshot.defects) {
    await executor.query(
      'INSERT INTO production_report_defects(report_id,defect_type_id,quantity) VALUES(?,?,?)',
      [id, Number(item.defect_type_id), item.quantity]
    );
  }

  await executor.query('DELETE FROM production_report_deductions WHERE report_id=?', [id]);
  for (const item of snapshot.deductions) {
    await executor.query(
      'INSERT INTO production_report_deductions(report_id,deduction_type_id,hours) VALUES(?,?,?)',
      [id, Number(item.deduction_type_id), item.hours]
    );
  }

  await executor.query(
    `DELETE md FROM production_report_machine_defects md
      INNER JOIN production_report_machine_lines ml ON ml.id=md.machine_line_id
      WHERE ml.report_id=?`,
    [id]
  );
  await executor.query('DELETE FROM production_report_machine_lines WHERE report_id=?', [id]);

  const insertColumns = machineLineFields;
  for (const entry of snapshot.machineLines) {
    const line = entry.line;
    const values = insertColumns.map((field) => {
      if (field === 'deductions_json' || field === 'defects_json') return dbJson(line[field]);
      if (field === 'participation_start_at' || field === 'participation_end_at') {
        const value = line[field];
        if (value == null) return null;
        const raw = value instanceof Date ? value.toISOString() : String(value).trim();
        // DATETIME stores wall-clock time, not an ISO timezone suffix.
        if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z?$/.test(raw)) {
          throw httpError(422,'ROLLBACK_SNAPSHOT_INVALID','Khoảng tham gia trong snapshot không hợp lệ');
        }
        return raw.replace('T',' ').replace(/Z$/,'');
      }
      return line[field] ?? null;
    });
    const [insertResult] = await executor.query(
      `INSERT INTO production_report_machine_lines(report_id,${insertColumns.join(',')})
       VALUES(${['?', ...insertColumns.map(() => '?')].join(',')})`,
      [id, ...values]
    );
    const newLineId = Number(insertResult.insertId);
    if (!Number.isInteger(newLineId) || newLineId <= 0) {
      throw httpError(500, 'ROLLBACK_MACHINE_LINE_INSERT_FAILED', 'Không lấy được ID dòng máy sau khi khôi phục');
    }
    for (const defect of entry.defects) {
      await executor.query(
        `INSERT INTO production_report_machine_defects
          (machine_line_id,defect_type_id,defect_code,defect_name,quantity)
         VALUES(?,?,?,?,?)`,
        [newLineId, defect.defect_type_id ?? null, String(defect.defect_code), defect.defect_name ?? null, defect.quantity]
      );
    }
  }
}

module.exports = { loadApprovedSnapshot, validateRestoreEventLinks, replaceApprovedChildrenFromSnapshot };
