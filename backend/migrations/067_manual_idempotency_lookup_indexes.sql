-- MANUAL ONLY. Review SHOW CREATE TABLE and backups before applying.
-- Never invoked by application/build. Apply only missing definitions, in order.
ALTER TABLE production_reports_temp ADD COLUMN ktc_gc_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.gc_group_request_id')),128)) VIRTUAL;
ALTER TABLE production_reports_temp ADD COLUMN ktc_mai_group_prefix VARCHAR(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci GENERATED ALWAYS AS (LEFT(JSON_UNQUOTE(JSON_EXTRACT(extra_data, '$.machine_group_request_id')),128)) VIRTUAL;
ALTER TABLE production_reports_temp ADD INDEX idx_ktc_worker_request (worker_id, client_request_id);
ALTER TABLE production_reports_temp ADD INDEX idx_ktc_gc_group (worker_id, ktc_gc_group_prefix);
ALTER TABLE production_reports_temp ADD INDEX idx_ktc_mai_group (worker_id, ktc_mai_group_prefix);
