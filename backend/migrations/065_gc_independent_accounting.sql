-- Manual additive migration; never run from startup or build.
-- No historical backfill: NULL means unknown, not zero.
CREATE TABLE IF NOT EXISTS gc_worker_report_groups (
  worker_id BIGINT NOT NULL,
  gc_group_request_id VARBINARY(480) NOT NULL,
  process_id BIGINT NOT NULL,
  work_date DATE NOT NULL,
  shift VARCHAR(20) NOT NULL,
  worker_total_hours DECIMAL(12,4) NULL,
  worker_deduction_hours DECIMAL(12,4) NULL,
  PRIMARY KEY (worker_id, gc_group_request_id)
);

ALTER TABLE machine_production_events
  ADD COLUMN physical_deduction_hours DECIMAL(12,4) NULL;
