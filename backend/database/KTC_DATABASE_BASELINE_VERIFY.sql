-- KTC DATABASE BASELINE VERIFICATION (READ ONLY)
-- Run after KTC_DATABASE_BASELINE_FINAL.sql, with the same database selected.
-- Run before administrator bootstrap. After template sync, expected active master counts:
-- GC 9/16; MAI 7/11; K1 43/3; K2 53/15; DO 5/17; CAN 4/6; EP 7/8; XLBV 14/0.
-- Expected: 50 tables, 9 processes, no seeded users/workers/reports, no retired
-- MAI codes, no K2/MAI code-prefix mismatches, and no orphan master relationships.
SELECT DATABASE() AS selected_database;
SELECT COUNT(*) AS table_count FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE';
SELECT COUNT(*) AS process_count FROM processes;
SELECT process_code, id, status FROM processes ORDER BY id;
-- This result set must be empty: frontend form schemas use these fixed process IDs.
SELECT expected.process_code, expected.expected_id, p.id AS actual_id
FROM (
  SELECT 'GC' AS process_code, 1 AS expected_id
  UNION ALL SELECT 'MAI', 2
  UNION ALL SELECT 'DO', 3
  UNION ALL SELECT 'K1', 4
  UNION ALL SELECT 'K2', 5
  UNION ALL SELECT 'XLBV', 6
  UNION ALL SELECT 'EP', 7
  UNION ALL SELECT 'CAN', 8
  UNION ALL SELECT 'SX3', 9
) expected
LEFT JOIN processes p ON p.process_code=expected.process_code
WHERE p.id IS NULL OR p.id<>expected.expected_id;
SELECT COUNT(*) AS active_machine_count FROM machines WHERE status='active';
SELECT COUNT(*) AS active_product_standard_count FROM product_standards WHERE status='active';
SELECT COUNT(*) AS active_product_standard_variant_count FROM product_standard_variants WHERE status='active';
SELECT COUNT(*) AS active_machine_standard_count FROM product_machine_standards WHERE is_active=1;
SELECT COUNT(*) AS active_machine_standard_variant_count FROM product_machine_standard_variants WHERE is_active=1;
SELECT COUNT(*) AS active_defect_count FROM defect_types WHERE status='active';
SELECT COUNT(*) AS active_deduction_count FROM deduction_types WHERE status='active';
SELECT p.process_code,
       (SELECT COUNT(*) FROM defect_types d WHERE d.process_id=p.id AND d.status='active') AS active_defects,
       (SELECT COUNT(*) FROM deduction_types d WHERE d.process_id=p.id AND d.status='active') AS active_deductions
FROM processes p
ORDER BY p.id;
-- This result set must be empty after the required template sync.
SELECT expected.process_code,
       expected.expected_defects,
       COALESCE(actual.active_defects, 0) AS actual_defects,
       expected.expected_deductions,
       COALESCE(actual.active_deductions, 0) AS actual_deductions
FROM (
  SELECT 'GC' AS process_code, 9 AS expected_defects, 16 AS expected_deductions
  UNION ALL SELECT 'MAI', 7, 11
  UNION ALL SELECT 'K1', 43, 3
  UNION ALL SELECT 'K2', 53, 15
  UNION ALL SELECT 'DO', 5, 17
  UNION ALL SELECT 'CAN', 4, 6
  UNION ALL SELECT 'EP', 7, 8
  UNION ALL SELECT 'XLBV', 14, 0
) expected
LEFT JOIN processes p ON p.process_code=expected.process_code
LEFT JOIN (
  SELECT process_id,
         SUM(CASE WHEN master_type='defect' THEN total ELSE 0 END) AS active_defects,
         SUM(CASE WHEN master_type='deduction' THEN total ELSE 0 END) AS active_deductions
  FROM (
    SELECT process_id, 'defect' AS master_type, COUNT(*) AS total
    FROM defect_types WHERE status='active' GROUP BY process_id
    UNION ALL
    SELECT process_id, 'deduction' AS master_type, COUNT(*) AS total
    FROM deduction_types WHERE status='active' GROUP BY process_id
  ) counts
  GROUP BY process_id
) actual ON actual.process_id=p.id
WHERE p.id IS NULL
   OR COALESCE(actual.active_defects, 0) <> expected.expected_defects
   OR COALESCE(actual.active_deductions, 0) <> expected.expected_deductions;
SELECT COUNT(*) AS k2_defect_prefix_mismatches
FROM defect_types d JOIN processes p ON p.id=d.process_id
WHERE p.process_code='K2' AND d.status='active' AND d.defect_code NOT LIKE 'K2_NG_%';
SELECT COUNT(*) AS k2_deduction_prefix_mismatches
FROM deduction_types d JOIN processes p ON p.id=d.process_id
WHERE p.process_code='K2' AND d.status='active' AND d.deduction_code NOT LIKE 'KTC_DED_K2_%';
SELECT COUNT(*) AS mai_defect_prefix_mismatches
FROM defect_types d JOIN processes p ON p.id=d.process_id
WHERE p.process_code='MAI' AND d.status='active' AND d.defect_code NOT LIKE 'MAI_NG_%';
SELECT COUNT(*) AS users_seeded FROM users;
SELECT COUNT(*) AS workers_seeded FROM workers;
SELECT COUNT(*) AS temp_reports_seeded FROM production_reports_temp;
SELECT COUNT(*) AS approved_reports_seeded FROM production_reports;
SELECT COUNT(*) AS retired_mai_product_standards FROM product_standards ps JOIN processes p ON p.id=ps.process_id WHERE p.process_code='MAI' AND ps.product_code IN ('QC8-1467','QC8-1470');
SELECT COUNT(*) AS retired_mai_machine_standards FROM product_machine_standards pms JOIN processes p ON p.id=pms.process_id WHERE p.process_code='MAI' AND pms.product_code IN ('QC8-1467','QC8-1470');
SELECT COUNT(*) AS retired_mai_machine_variants FROM product_machine_standard_variants pmv JOIN processes p ON p.id=pmv.process_id WHERE p.process_code='MAI' AND pmv.product_code IN ('QC8-1467','QC8-1470');
SELECT COUNT(*) AS missing_client_request_unique_index FROM (SELECT 1 AS missing WHERE NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='uq_prt_worker_client_request')) AS check_index;
SELECT COUNT(*) AS orphan_machines FROM machines m LEFT JOIN processes p ON p.id=m.process_id WHERE p.id IS NULL;
SELECT COUNT(*) AS invalid_machine_standard_relations FROM product_machine_standards pms LEFT JOIN processes p ON p.id=pms.process_id LEFT JOIN machines m ON m.id=pms.machine_id WHERE p.id IS NULL OR m.id IS NULL OR m.process_id<>pms.process_id;
SELECT COUNT(*) AS orphan_defect_types FROM defect_types d LEFT JOIN processes p ON p.id=d.process_id WHERE p.id IS NULL;
SELECT COUNT(*) AS orphan_deduction_types FROM deduction_types d LEFT JOIN processes p ON p.id=d.process_id WHERE p.id IS NULL;
