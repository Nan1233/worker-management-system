-- KTC DATABASE BASELINE VERIFICATION (READ ONLY)
-- Run after KTC_DATABASE_BASELINE_FINAL.sql, with the same database selected.
-- Expected values: 50 tables, 9 processes, 0 seeded users/workers/reports,
-- 0 retired MAI standards, and 0 orphan master-data relationships.
SELECT DATABASE() AS selected_database;
SELECT COUNT(*) AS table_count FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE';
SELECT COUNT(*) AS process_count FROM processes;
SELECT process_code, id, status FROM processes ORDER BY id;
SELECT COUNT(*) AS active_machine_count FROM machines WHERE status='active';
SELECT COUNT(*) AS active_product_standard_count FROM product_standards WHERE status='active';
SELECT COUNT(*) AS active_product_standard_variant_count FROM product_standard_variants WHERE status='active';
SELECT COUNT(*) AS active_machine_standard_count FROM product_machine_standards WHERE is_active=1;
SELECT COUNT(*) AS active_machine_standard_variant_count FROM product_machine_standard_variants WHERE is_active=1;
SELECT COUNT(*) AS active_defect_count FROM defect_types WHERE status='active';
SELECT COUNT(*) AS active_deduction_count FROM deduction_types WHERE status='active';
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
