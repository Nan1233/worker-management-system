#!/usr/bin/env bash
set -euo pipefail
# Disposable benchmark only. Never emit credentials, SQL text or row values.
[[ "$DB_HOST" == 127.0.0.1 && "$DB_NAME" == worker_management_staging_local && "$KTC_LOAD_CONFIRM" == ISOLATED_TEST_ONLY && "$NODE_ENV" == test ]] || exit 1
phase="${1:?phase required}"
[[ "$phase" == before || "$phase" == after ]] || exit 1
export MYSQL_PWD="$DB_PASSWORD"
db=(mysql --batch --raw -h "$DB_HOST" -u "$DB_USER" "$DB_NAME")
marker=$("${db[@]}" --skip-column-names -e "SELECT COUNT(*) FROM ktc_integration_marker WHERE purpose='DISPOSABLE_SYNTHETIC_TEST_ONLY'")
[[ "$marker" == 1 ]] || exit 1
echo "COMMIT_DIAGNOSTICS $phase"
"${db[@]}" -e "SHOW GLOBAL VARIABLES WHERE Variable_name IN ('innodb_flush_log_at_trx_commit','sync_binlog','log_bin','innodb_log_buffer_size','innodb_redo_log_capacity'); SHOW GLOBAL STATUS WHERE Variable_name IN ('Com_commit','Com_rollback','Innodb_log_waits','Innodb_log_write_requests','Innodb_log_writes','Innodb_os_log_fsyncs','Innodb_os_log_written','Innodb_data_fsyncs','Innodb_data_pending_fsyncs','Innodb_row_lock_time','Innodb_row_lock_waits','Threads_running','Binlog_cache_disk_use');" | tee "validation-artifacts/commit-$phase.tsv"
# Host counters only; capture CPU steal/iowait and disk totals, without paths or process command lines.
awk '/^cpu / {print "CPU_COUNTERS", $0}' /proc/stat
awk '{print "DISK_COUNTERS",$3,$4,$7,$8,$11,$13,$14}' /proc/diskstats
