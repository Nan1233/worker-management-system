-- Separate first-pass observation eligibility; historical report rows are untouched.
ALTER TABLE product_standards ADD COLUMN IF NOT EXISTS gc_kqd_first_enabled TINYINT NOT NULL DEFAULT 0;
UPDATE product_standards ps JOIN processes p ON p.id=ps.process_id
SET ps.gc_kqd_first_enabled=1
WHERE UPPER(TRIM(p.process_code))='GC'
AND UPPER(TRIM(ps.product_code)) IN ('4563','7133','6773','9477','6270','3880','1657','5091','9968','598','1660','2801','7630','8052','9740','9565','6262');
