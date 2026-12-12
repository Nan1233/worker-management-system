-- Manual database-first migration. Test on disposable database before any authorized rollout.
-- DECIMAL(21,2) retains all 19 signed BIGINT integer digits plus 2 kg decimal digits.
ALTER TABLE production_reports_temp
  MODIFY COLUMN tt_ok DECIMAL(21,2) NOT NULL DEFAULT 0,
  MODIFY COLUMN tt_ng DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_reports
  MODIFY COLUMN tt_ok DECIMAL(21,2) NOT NULL DEFAULT 0,
  MODIFY COLUMN tt_ng DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_temp_defects
  MODIFY COLUMN quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_report_defects
  MODIFY COLUMN quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_temp_machine_lines
  MODIFY COLUMN ok_quantity DECIMAL(21,2) NOT NULL DEFAULT 0,
  MODIFY COLUMN ng_quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_report_machine_lines
  MODIFY COLUMN ok_quantity DECIMAL(21,2) NOT NULL DEFAULT 0,
  MODIFY COLUMN ng_quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_temp_machine_defects
  MODIFY COLUMN quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
ALTER TABLE production_report_machine_defects
  MODIFY COLUMN quantity DECIMAL(21,2) NOT NULL DEFAULT 0;
