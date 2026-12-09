-- KTC Task 02 approved GC PRODUCT achievement policy.
-- Training changes worker plan only; it does not reduce entered/physical output.
INSERT INTO production_formula_settings
  (scope_code, process_id, apply_training_percent, output_formula, output_per_hour_formula,
   achievement_formula, ng_rate_formula, actual_time_formula,
   threshold_red, threshold_orange, threshold_yellow, threshold_green)
SELECT 'PROCESS:GC', id, 1, 'ENTERED_OUTPUT', 'ADJUSTED_OUTPUT_DIV_ACTUAL_TIME',
       'OUTPUT_DIV_PLANNED_OUTPUT', 'NG_DIV_OK_PLUS_NG', 'DATABASE_SNAPSHOT',
       80, 95, 100, 110
  FROM processes WHERE UPPER(TRIM(process_code))='GC'
ON DUPLICATE KEY UPDATE
  process_id=VALUES(process_id), apply_training_percent=VALUES(apply_training_percent),
  output_formula=VALUES(output_formula), output_per_hour_formula=VALUES(output_per_hour_formula),
  achievement_formula=VALUES(achievement_formula), ng_rate_formula=VALUES(ng_rate_formula),
  actual_time_formula=VALUES(actual_time_formula), threshold_red=VALUES(threshold_red),
  threshold_orange=VALUES(threshold_orange), threshold_yellow=VALUES(threshold_yellow),
  threshold_green=VALUES(threshold_green);
