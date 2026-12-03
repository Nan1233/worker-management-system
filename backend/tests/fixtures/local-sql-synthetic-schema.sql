-- ONLY for a newly created disposable local database ktc_it_synthetic.
-- Never import into company databases. No DROP, DELETE, TRUNCATE or USE statements.
-- Run as local fixture administrator, not application runtime account.
CREATE TABLE ktc_integration_marker (
  id INT PRIMARY KEY, purpose VARCHAR(64) NOT NULL
) ENGINE=InnoDB;
INSERT INTO ktc_integration_marker VALUES (1,'DISPOSABLE_SYNTHETIC_TEST_ONLY');

CREATE TABLE production_temp_machine_lines (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  temp_report_id BIGINT NOT NULL,
  machine_event_id BIGINT NULL,
  machine_id BIGINT NULL,
  machine_code VARCHAR(100) NOT NULL,
  product_standard_id BIGINT NULL,
  standard_version_id BIGINT NULL,
  machine_standard_id BIGINT NULL,
  product_code VARCHAR(100) NOT NULL,
  machine_time_hours DECIMAL(16,6),
  standard_output DECIMAL(16,6),
  standard_time_seconds DECIMAL(16,6),
  standard_source VARCHAR(100),
  ok_quantity INT, ng_quantity INT,
  maximum_output DECIMAL(16,6),
  deduction_time_hours DECIMAL(16,6),
  deductions_json JSON,
  counted_output DECIMAL(16,6),
  earned_standard_hours DECIMAL(16,6),
  defects_json JSON,
  sort_order INT NOT NULL,
  UNIQUE KEY uq_temp_sort (temp_report_id,sort_order)
) ENGINE=InnoDB;
CREATE TABLE production_temp_machine_defects (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  machine_line_id BIGINT NOT NULL,
  defect_type_id BIGINT NULL,
  defect_code VARCHAR(100),
  defect_name VARCHAR(100),
  quantity INT NOT NULL,
  KEY ix_machine_line (machine_line_id)
) ENGINE=InnoDB;

CREATE TABLE workers (
  id BIGINT PRIMARY KEY, worker_code VARCHAR(100)
) ENGINE=InnoDB;
CREATE TABLE processes (
  id BIGINT PRIMARY KEY, process_code VARCHAR(20)
) ENGINE=InnoDB;
CREATE TABLE production_reports (
  id BIGINT PRIMARY KEY,
  worker_id BIGINT NOT NULL,
  process_id BIGINT NOT NULL,
  work_date DATE NOT NULL,
  shift VARCHAR(10),
  operation_mode VARCHAR(20),
  machine_no VARCHAR(100),
  status VARCHAR(20),
  total_time DECIMAL(16,6),
  actual_time DECIMAL(16,6),
  deduction_time DECIMAL(16,6)
) ENGINE=InnoDB;
CREATE TABLE production_report_machine_lines (
  id BIGINT PRIMARY KEY,
  report_id BIGINT NOT NULL,
  machine_event_id BIGINT NULL,
  machine_code VARCHAR(100),
  machine_time_hours DECIMAL(16,6),
  deduction_time_hours DECIMAL(16,6),
  deductions_json JSON,
  sort_order INT NOT NULL,
  KEY ix_report_sort (report_id,sort_order)
) ENGINE=InnoDB;
CREATE TABLE machine_production_events (
  id BIGINT PRIMARY KEY, machine_code VARCHAR(100),
  work_date DATE, shift VARCHAR(10), status VARCHAR(20),
  machine_time_hours DECIMAL(16,6)
) ENGINE=InnoDB;
INSERT INTO workers VALUES (1,'SYNTHETIC-001'),(2,'SYNTHETIC-002');
INSERT INTO processes VALUES (1,'GC');
INSERT INTO production_reports VALUES
 (1,1,1,'2026-09-01','A','MACHINE','5','approved',8,7,1),
 (2,2,1,'2026-09-01','A','MACHINE','6','approved',4,3.5,0.5),
 (3,1,1,'2026-09-02','A','MACHINE','5','approved',8,7,1);
INSERT INTO machine_production_events VALUES (1,'5','2026-09-01','A','approved',8),(2,'5','2026-09-02','A','approved',8);
INSERT INTO production_report_machine_lines VALUES
 (1,1,1,'5',8,1,'[]',1),
 (2,2,NULL,'6',4,0.5,'[]',1),
 (3,3,2,'5',8,1,'[]',1),
 (4,3,2,'5',8,1,'[]',2);
