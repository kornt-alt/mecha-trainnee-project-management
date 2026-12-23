-- Adds notification read timestamps without backfilling unknown history; exactly one DDL statement.
ALTER TABLE notifications ADD COLUMN read_at DATETIME(6) NULL AFTER is_read;
