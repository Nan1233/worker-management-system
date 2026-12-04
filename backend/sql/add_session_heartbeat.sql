-- Explicit opt-in schema upgrade for HT05. Review target database before execution.
-- Run once on the isolated staging database first. Never run from request handlers.
-- Existing sessions remain NULL until a valid heartbeat is received.
ALTER TABLE user_sessions ADD COLUMN last_heartbeat_at DATETIME NULL;
