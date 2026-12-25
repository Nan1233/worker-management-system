-- Manual additive migration. Apply only to the intended database.
-- Skip each ALTER if its column already exists with the expected definition.
-- Historical machine run hours remain unknown (NULL); no backfill.
ALTER TABLE production_temp_machine_lines ADD COLUMN actual_time_hours DECIMAL(12,4) NULL DEFAULT NULL AFTER machine_time_hours;
ALTER TABLE production_report_machine_lines ADD COLUMN actual_time_hours DECIMAL(12,4) NULL DEFAULT NULL AFTER machine_time_hours;
