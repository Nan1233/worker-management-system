from pathlib import Path
import re
def replace(path,old,new):
    p=Path(path); s=p.read_text()
    assert s.count(old)==1,(path,old,s.count(old))
    p.write_text(s.replace(old,new))
p='backend/migrations/062_gc_machine_participation_intervals.sql'
for table in ['production_temp_machine_lines','production_report_machine_lines']:
    replace(p,f"ALTER TABLE {table}\n  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code,\n  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;",f"ALTER TABLE {table}\n  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code;\nALTER TABLE {table}\n  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;")
p='backend/tests/integration/harness.js'
old="await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_worker_request, DROP INDEX idx_ktc_gc_group, DROP INDEX idx_ktc_mai_group, DROP COLUMN ktc_gc_group_prefix, DROP COLUMN ktc_mai_group_prefix');"
new="for (const ddl of ['DROP INDEX idx_ktc_worker_request','DROP INDEX idx_ktc_gc_group','DROP INDEX idx_ktc_mai_group','DROP COLUMN ktc_gc_group_prefix','DROP COLUMN ktc_mai_group_prefix']) await connection.query('ALTER TABLE production_reports_temp '+ddl);"
replace(p,old,new)
replace(p,"await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group, ADD INDEX idx_ktc_gc_group (ktc_gc_group_prefix,worker_id)');","await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group');\n        await connection.query('ALTER TABLE production_reports_temp ADD INDEX idx_ktc_gc_group (ktc_gc_group_prefix,worker_id)');")
p='backend/controllers/dashboardController.js'
replace(p,"FROM production_reports r LEFT JOIN production_report_machine_lines ml ON r.id=ml.report_id AND NOT (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) WHERE r.status","FROM production_reports r LEFT JOIN processes product_process ON product_process.id=r.process_id LEFT JOIN production_report_machine_lines ml ON r.id=ml.report_id AND NOT (r.process_id IN (7,8,60002,60003) OR COALESCE(product_process.process_code IN ('XLBV','SX3'),0)) WHERE r.status")
# Inventory all active migrations and archived bootstrap DDL for review.
for p in sorted(Path('backend/migrations').glob('*.sql')):
    print(p, 'multi-action candidates:',len(re.findall(r',\\s*(?:ADD|DROP|MODIFY|CHANGE)\\s+(?:COLUMN|INDEX|KEY)',p.read_text(),re.I)))
