'use strict';
// Pure TEST-only dry-run planner. This module NEVER executes SQL or deletes data.
const EXPECTED = 'worker_management_test';
const KEEP = Object.freeze(['processes','machines','product_standards','product_standard_variants','defect_types','deduction_types']);
const RESEED = Object.freeze(['users','workers','worker_processes','manager_processes']);
const RESET_LEDGER = Object.freeze(['ktc_test_seed_runs','ktc_test_seed_leases']);
const REPORT_HINTS = Object.freeze(['production_reports','production_reports_temp','production_report_machine_lines','production_report_machine_defects','production_report_versions','report_versions','production_report_temp_machine_lines','activity_logs','notifications','sessions']);
function planTestReset(inventory, backup = null) {
  if (!inventory || inventory.database !== EXPECTED || inventory.readOnly !== true || !inventory.tableCounts || typeof inventory.tableCounts !== 'object' || Array.isArray(inventory.tableCounts)) throw new Error('TEST_RESET_INVENTORY_INVALID');
  const tables = Object.keys(inventory.tableCounts).sort();
  if (tables.length !== 52 || tables.some(t => !/^[a-zA-Z0-9_]+$/.test(t) || !Number.isSafeInteger(inventory.tableCounts[t]) || inventory.tableCounts[t] < 0)) throw new Error('TEST_RESET_INVENTORY_INCOMPLETE');
  const manifest = tables.map(table => {
    const classification = KEEP.includes(table) ? 'KEEP' : RESEED.includes(table) ? 'RESEED' : RESET_LEDGER.includes(table) ? 'RESET_LEDGER' : REPORT_HINTS.includes(table) ? 'DELETE_CANDIDATE' : 'REVIEW';
    return {table, rows:inventory.tableCounts[table], classification};
  });
  const backupVerified = backup?.success === true && backup?.database === EXPECTED && backup?.tableCount === tables.length && Number.isSafeInteger(backup?.rowCount) && backup.rowCount >= 0 && typeof backup?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(backup.sha256);
  const blockers = [];
  if (!backupVerified) blockers.push('BACKUP_ARTIFACT_NOT_VERIFIED');
  if (!backup?.restoreDrillVerified) blockers.push('RESTORE_DRILL_NOT_VERIFIED');
  if (inventory.foreignKeys?.length) blockers.push('FOREIGN_KEY_DEPENDENCIES_REVIEW');
  if (!Array.isArray(inventory.foreignKeys)) blockers.push('FOREIGN_KEYS_NOT_INVENTORIED');
  if (!Array.isArray(inventory.seedRuns) || !Array.isArray(inventory.seedLeases)) blockers.push('SEED_LEDGER_NOT_INVENTORIED');
  if (inventory.seedLeases?.some(x => !x || typeof x.expires_at === 'undefined')) blockers.push('LEASE_STATE_UNKNOWN');
  if (inventory.seedLeases?.length) blockers.push('SEED_LEASE_REQUIRES_QUIESCENCE');
  if (manifest.some(x=>x.classification==='REVIEW' && x.rows>0)) blockers.push('UNCLASSIFIED_NONEMPTY_TABLES');
  if (manifest.some(x=>x.classification==='DELETE_CANDIDATE' && x.rows>0)) blockers.push('DELETE_SCOPE_NOT_APPROVED');
  if (inventory.seedWorkerCodeCollisions?.length || inventory.seedUsernameCollisions?.length) blockers.push('SEED_IDENTITY_COLLISIONS_REQUIRE_RECONCILIATION');
  blockers.push('OWNER_RESET_APPROVAL_REQUIRED');
  return {database:EXPECTED,dryRun:true,canExecute:false,doNotRelease:true,backupVerified,manifest,blockers:[...new Set(blockers)],rollback:{method:'restore_verified_backup_into_empty_disposable_database_first',requires:['backup checksum and manifest','restore drill with exact counts','TEST identity verification','writer quiescence','owner approval'],neverRestoreDirectlyIntoLiveTest:true}};
}
module.exports={planTestReset,KEEP,RESEED,RESET_LEDGER};
