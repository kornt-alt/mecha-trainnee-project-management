-- Indexes notification read queries; exactly one DDL statement.
ALTER TABLE notifications ADD KEY idx_notifications_user_read_at (userid, read_at, created_at, id);
