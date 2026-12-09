# KTC TEST data seeding

Run this only after `KTC_DATABASE_BASELINE_FINAL.sql` and the template master-data sync have completed on the isolated `worker_management_test` database.

## 1. Confirm backend environment

In `backend/.env`, set the connection to the TEST database only:

- `DB_NAME=worker_management_test`
- Set `DB_HOST`, `DB_PORT`, `DB_USER`, and `DB_PASSWORD` to the TEST connection.
- Do not use the MAIN database connection.

## 2. Preview

From the `backend` directory:

```bash
npm ci
node scripts/seedTestData.js --dry-run
```

Expected plan: 9 processes, 12 users, 9 workers, 9 worker-process assignments, 9 manager-process assignments, 9 pending reports, and 9 approved reports. Dry-run performs no writes.

## 3. Apply

```bash
node scripts/seedTestData.js --apply
```

The script generates one random password for the seeded test accounts and prints it once after commit. Save it securely for TEST use and change it after first login. Alternatively, set `KTC_TEST_SEED_PASSWORD` before running; the password is never written to source control.

Seeded usernames:

- `ktc.test.admin`
- `ktc.test.manager`
- `ktc.test.lead`
- `ktc.worker.9101` through `ktc.worker.9109`

Worker codes 9101–9109 are synthetic TEST-only identifiers, one mapped to each process: GC, MAI, DO, K1, K2, XLBV, EP, CAN, SX3.

The manager is assigned all nine processes. Each worker is assigned only its corresponding process. The script creates one pending report and one approved report for each process.

## Safety and reruns

- The script checks the connected database name and refuses any name that is not clearly test/staging/dev.
- It refuses to run if any users, workers, pending reports, or approved reports already exist.
- It does not delete, truncate, or update existing records.
- The write phase is transactional and rolls back on failure.
- The script does not create the first `super_admin`; use the existing `createSuperAdmin.js` bootstrap separately if required.
