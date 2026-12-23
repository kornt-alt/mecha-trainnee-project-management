-- Phase 2 migration; apply after telegram_central_delivery_attempts.sql.
-- Adds a terminal ambiguous delivery state and safe HTTP response metadata.
ALTER TABLE central_telegram_deliveries
  MODIFY COLUMN status ENUM('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous')
  NOT NULL DEFAULT 'pending';

ALTER TABLE central_telegram_delivery_attempts
  ADD COLUMN http_status SMALLINT UNSIGNED NULL AFTER outcome;

ALTER TABLE central_telegram_delivery_attempts
  MODIFY COLUMN outcome ENUM('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired','permanent_failure','retryable_failure')
  NOT NULL DEFAULT 'not_started';
