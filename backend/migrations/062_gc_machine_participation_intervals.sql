-- GC handoff and shared capacity need real intervals; duration totals cannot prove overlap.
ALTER TABLE production_temp_machine_lines
  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code,
  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;
ALTER TABLE production_report_machine_lines
  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code,
  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;

-- Retain only the pre-existing explicitly configured GC shared-machine set,
-- represented by DB capacity > 1. Cap legacy value 4 to the approved maximum 2.
UPDATE machines m JOIN processes p ON p.id=m.process_id
   SET m.max_workers_per_machine=2
 WHERE p.process_code='GC' AND m.max_workers_per_machine>1;
