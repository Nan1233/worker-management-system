const db = require("../config/db");

const query = (sql, params = []) =>
    new Promise((resolve, reject) => {
        db.query(sql, params, (error, rows) => {
            if (error) return reject(error);
            resolve(rows);
        });
    });

const PRODUCT_STANDARD_SELECT = `
    SELECT
        ps.id,
        ps.process_id,
        p.process_code,
        ps.work_type,
        ps.product_code,
        ps.gc_kqd_first_enabled,
        ps.standard_output,
        COALESCE(ps.exclude_kqd_from_tt, 0) AS exclude_kqd_from_tt,
        EXISTS(
            SELECT 1 FROM product_machine_standards pms
            WHERE pms.process_id = ps.process_id
              AND pms.product_code = ps.product_code
              AND pms.is_active = 1
        ) AS has_machine_specific_standard,
        COALESCE((
            SELECT GROUP_CONCAT(DISTINCT m.machine_code ORDER BY m.machine_code SEPARATOR ',')
            FROM product_machine_standards pms2
            JOIN machines m
              ON m.id = pms2.machine_id
             AND m.process_id = pms2.process_id
             AND m.status = 'active'
            WHERE pms2.process_id = ps.process_id
              AND pms2.product_code = ps.product_code
              AND pms2.is_active = 1
        ), '') AS eligible_machine_codes
    FROM product_standards ps
    JOIN processes p ON p.id = ps.process_id
`;

exports.findByProcess = async (processId) => query(`${PRODUCT_STANDARD_SELECT}
    WHERE ps.process_id = ?
      AND ps.status = 'active'
      AND p.status = 'active'
      AND (
        ps.standard_output > 0
        OR (UPPER(TRIM(p.process_code)) = 'GC' AND UPPER(TRIM(ps.product_code)) IN ('XUATNHAP', 'KTCD', 'TAIPP'))
      )
    ORDER BY ps.product_code ASC, ps.id ASC
`, [processId]);

exports.findByProcessCode = async (processCode) => query(`${PRODUCT_STANDARD_SELECT}
    WHERE UPPER(TRIM(p.process_code)) = UPPER(TRIM(?))
      AND ps.status = 'active'
      AND p.status = 'active'
      AND (
        ps.standard_output > 0
        OR (UPPER(TRIM(p.process_code)) = 'GC' AND UPPER(TRIM(ps.product_code)) IN ('XUATNHAP', 'KTCD', 'TAIPP'))
      )
    ORDER BY ps.product_code ASC, ps.id ASC
`, [processCode]);
