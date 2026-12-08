-- KTC DATABASE BASELINE PREFLIGHT (READ ONLY)
-- Run this file separately before KTC_DATABASE_BASELINE_FINAL.sql.
-- Continue only when target_database is your newly created TEST database
-- and existing_base_table_count = 0. This is a manual confirmation, not an
-- automatic execution lock; do not batch-run this with the baseline file.
SELECT DATABASE() AS target_database,
       (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_type='BASE TABLE') AS existing_base_table_count;
