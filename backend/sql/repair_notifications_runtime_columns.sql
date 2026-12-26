-- KTC manual schema repair: notification runtime columns.
-- Apply manually to the intended database after taking a backup.
-- This project intentionally has no automatic migration runner.
-- The statements are idempotent and safe to re-run on MySQL/TiDB.

SET @ktc_notification_ddl = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'link_url') = 0,
  'ALTER TABLE notifications ADD COLUMN link_url VARCHAR(1000) NULL AFTER message',
  'SELECT 1'
);
PREPARE ktc_notification_stmt FROM @ktc_notification_ddl;
EXECUTE ktc_notification_stmt;
DEALLOCATE PREPARE ktc_notification_stmt;

SET @ktc_notification_ddl = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'entity_type') = 0,
  'ALTER TABLE notifications ADD COLUMN entity_type VARCHAR(80) NULL AFTER link_url',
  'SELECT 1'
);
PREPARE ktc_notification_stmt FROM @ktc_notification_ddl;
EXECUTE ktc_notification_stmt;
DEALLOCATE PREPARE ktc_notification_stmt;

SET @ktc_notification_ddl = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND COLUMN_NAME = 'entity_id') = 0,
  'ALTER TABLE notifications ADD COLUMN entity_id BIGINT NULL AFTER entity_type',
  'SELECT 1'
);
PREPARE ktc_notification_stmt FROM @ktc_notification_ddl;
EXECUTE ktc_notification_stmt;
DEALLOCATE PREPARE ktc_notification_stmt;

SET @ktc_notification_ddl = IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'notifications' AND INDEX_NAME = 'idx_notification_entity') = 0,
  'CREATE INDEX idx_notification_entity ON notifications (entity_type, entity_id)',
  'SELECT 1'
);
PREPARE ktc_notification_stmt FROM @ktc_notification_ddl;
EXECUTE ktc_notification_stmt;
DEALLOCATE PREPARE ktc_notification_stmt;
