-- Adds append-only per-claim audit records for Central Telegram delivery attempts.
CREATE TABLE IF NOT EXISTS central_telegram_delivery_attempts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  delivery_id BIGINT UNSIGNED NOT NULL,
  attempt_number INT UNSIGNED NOT NULL,
  claim_token CHAR(36) NOT NULL,
  worker_id VARCHAR(100) NOT NULL,
  claimed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lease_expires_at DATETIME NOT NULL,
  request_started_at DATETIME NULL,
  completed_at DATETIME NULL,
  outcome ENUM('not_started','in_flight','sent','failed','ambiguous','retry_scheduled','lease_expired') NOT NULL DEFAULT 'not_started',
  telegram_error_code VARCHAR(64) NULL,
  telegram_message_id VARCHAR(32) NULL,
  retry_decision ENUM('retry','no_retry') NULL,
  retry_after_seconds INT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_central_delivery_attempt_number (delivery_id, attempt_number),
  UNIQUE KEY uq_central_delivery_claim_token (claim_token),
  KEY idx_central_delivery_attempt_history (delivery_id, attempt_number),
  CONSTRAINT fk_central_delivery_attempt_delivery FOREIGN KEY (delivery_id)
    REFERENCES central_telegram_deliveries(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
