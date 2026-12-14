-- Manual additive migration; no historical hours are changed.
ALTER TABLE gc_worker_report_groups ADD COLUMN group_version BIGINT NOT NULL DEFAULT 1;
