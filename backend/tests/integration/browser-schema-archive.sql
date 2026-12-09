-- Test-only archive: 027 c4f1e648, 028 3fe34902, 059 1bbfc615; IF NOT EXISTS removed for fresh MySQL fixture compatibility.
-- KTC 027: Restore notification runtime columns required by backend notification APIs.
-- TiDB-safe: do not use AFTER on a column that may not exist in the current schema.

ALTER TABLE notifications
  ADD COLUMN link_url VARCHAR(1000) NULL;

ALTER TABLE notifications
  ADD COLUMN entity_type VARCHAR(80) NULL;

ALTER TABLE notifications
  ADD COLUMN entity_id BIGINT NULL;

CREATE INDEX idx_notification_entity
  ON notifications (entity_type, entity_id);

-- Report edit proposals: lead/manager can create and maintain proposals without directly changing the pending report.
CREATE TABLE IF NOT EXISTS report_edit_proposals (
    id BIGINT NOT NULL AUTO_INCREMENT,
    report_id BIGINT NOT NULL,
    proposer_user_id BIGINT NOT NULL,
    proposer_role VARCHAR(20) NOT NULL,
    reason VARCHAR(1000) NOT NULL,
    proposed_data JSON NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_rep_edit_proposals_report (report_id),
    KEY idx_rep_edit_proposals_user (proposer_user_id),
    KEY idx_rep_edit_proposals_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- KTC 059: store the Cắt/Lồng work type of each GC machine in the machine master.
--
-- Before this migration the backend and frontend inferred the work type from the
-- machine-code prefix (C1..C12 => Cắt, ML1..ML20 => Lồng). That allow-list silently
-- rejected C13 (added by migration 054) with GC_WORK_TYPE_UNRESOLVED, and the
-- frontend and backend used different ranges. The machine master is now the
-- single source of truth: machines.gc_work_type is 'CUT', 'LONG' or NULL.
--
-- Backfill is evidence-based and intentionally narrow: only GC machines whose
-- seeded machine_name states the type ("Máy cắt số N" / "Máy lồng số N", see
-- migrations 049 and 054) are classified. Any other machine stays NULL and the
-- application reports "chưa được cấu hình loại gia công" instead of guessing.
-- Existing production reports are not touched. Idempotent: only rows that are
-- still NULL are updated, and the column is added only if missing.

ALTER TABLE machines
  ADD COLUMN gc_work_type VARCHAR(10) NULL;

UPDATE machines m
JOIN processes p ON p.id = m.process_id
SET m.gc_work_type = 'CUT'
WHERE UPPER(TRIM(p.process_code)) = 'GC'
  AND m.gc_work_type IS NULL
  AND m.machine_name REGEXP '^Máy cắt số [0-9]+';

UPDATE machines m
JOIN processes p ON p.id = m.process_id
SET m.gc_work_type = 'LONG'
WHERE UPPER(TRIM(p.process_code)) = 'GC'
  AND m.gc_work_type IS NULL
  AND m.machine_name REGEXP '^Máy lồng số [0-9]+';
