-- MANUAL ONLY. Run in the selected database after backup; stop on any error.
-- Never invoked by application/build. Validate existing definitions before skipping DDL.

SET @ktc067_existing = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND column_name='ktc_gc_group_prefix');
SET @ktc067_valid = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND column_name='ktc_gc_group_prefix' AND LOWER(column_type)='varchar(128)' AND collation_name='utf8mb4_unicode_ci' AND is_nullable='YES' AND LOWER(extra) LIKE '%virtual generated%' AND REPLACE(REPLACE(REPLACE(REPLACE(LOWER(generation_expression),' ','') ,CHAR(96),''),'_utf8mb4',''),'_utf8','') = 'left(json_unquote(json_extract(extra_data,''$.gc_group_request_id'')),128)');
SET @ktc067_ddl = IF(@ktc067_existing=0, 'ALTER TABLE production_reports_temp ADD COLUMN ktc_gc_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(extra_data, ''$.gc_group_request_id'')),128)) VIRTUAL', IF(@ktc067_existing=1 AND @ktc067_valid=1, 'SELECT 1 AS ktc067_already_valid', 'SELECT KTC067_INCOMPATIBLE_ktc_gc_group_prefix FROM production_reports_temp'));
PREPARE ktc067_stmt FROM @ktc067_ddl;
EXECUTE ktc067_stmt;
DEALLOCATE PREPARE ktc067_stmt;

SET @ktc067_existing = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND column_name='ktc_mai_group_prefix');
SET @ktc067_valid = (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND column_name='ktc_mai_group_prefix' AND LOWER(column_type)='varchar(128)' AND collation_name='utf8mb4_unicode_ci' AND is_nullable='YES' AND LOWER(extra) LIKE '%virtual generated%' AND REPLACE(REPLACE(REPLACE(REPLACE(LOWER(generation_expression),' ','') ,CHAR(96),''),'_utf8mb4',''),'_utf8','') = 'left(json_unquote(json_extract(extra_data,''$.machine_group_request_id'')),128)');
SET @ktc067_ddl = IF(@ktc067_existing=0, 'ALTER TABLE production_reports_temp ADD COLUMN ktc_mai_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(extra_data, ''$.machine_group_request_id'')),128)) VIRTUAL', IF(@ktc067_existing=1 AND @ktc067_valid=1, 'SELECT 1 AS ktc067_already_valid', 'SELECT KTC067_INCOMPATIBLE_ktc_mai_group_prefix FROM production_reports_temp'));
PREPARE ktc067_stmt FROM @ktc067_ddl;
EXECUTE ktc067_stmt;
DEALLOCATE PREPARE ktc067_stmt;

SET @ktc067_existing = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_worker_request');
SET @ktc067_valid = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_worker_request' AND non_unique=1 AND sub_part IS NULL AND ((seq_in_index=1 AND column_name='worker_id') OR (seq_in_index=2 AND column_name='client_request_id')));
SET @ktc067_ddl = IF(@ktc067_existing=0, 'ALTER TABLE production_reports_temp ADD INDEX idx_ktc_worker_request (worker_id, client_request_id)', IF(@ktc067_existing=2 AND @ktc067_valid=2, 'SELECT 1 AS ktc067_already_valid', 'SELECT KTC067_INCOMPATIBLE_idx_ktc_worker_request FROM production_reports_temp'));
PREPARE ktc067_stmt FROM @ktc067_ddl;
EXECUTE ktc067_stmt;
DEALLOCATE PREPARE ktc067_stmt;

SET @ktc067_existing = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_gc_group');
SET @ktc067_valid = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_gc_group' AND non_unique=1 AND sub_part IS NULL AND ((seq_in_index=1 AND column_name='worker_id') OR (seq_in_index=2 AND column_name='ktc_gc_group_prefix')));
SET @ktc067_ddl = IF(@ktc067_existing=0, 'ALTER TABLE production_reports_temp ADD INDEX idx_ktc_gc_group (worker_id, ktc_gc_group_prefix)', IF(@ktc067_existing=2 AND @ktc067_valid=2, 'SELECT 1 AS ktc067_already_valid', 'SELECT KTC067_INCOMPATIBLE_idx_ktc_gc_group FROM production_reports_temp'));
PREPARE ktc067_stmt FROM @ktc067_ddl;
EXECUTE ktc067_stmt;
DEALLOCATE PREPARE ktc067_stmt;

SET @ktc067_existing = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_mai_group');
SET @ktc067_valid = (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='production_reports_temp' AND index_name='idx_ktc_mai_group' AND non_unique=1 AND sub_part IS NULL AND ((seq_in_index=1 AND column_name='worker_id') OR (seq_in_index=2 AND column_name='ktc_mai_group_prefix')));
SET @ktc067_ddl = IF(@ktc067_existing=0, 'ALTER TABLE production_reports_temp ADD INDEX idx_ktc_mai_group (worker_id, ktc_mai_group_prefix)', IF(@ktc067_existing=2 AND @ktc067_valid=2, 'SELECT 1 AS ktc067_already_valid', 'SELECT KTC067_INCOMPATIBLE_idx_ktc_mai_group FROM production_reports_temp'));
PREPARE ktc067_stmt FROM @ktc067_ddl;
EXECUTE ktc067_stmt;
DEALLOCATE PREPARE ktc067_stmt;
