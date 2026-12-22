-- Phase 3 migration; apply after telegram_central_delivery_attempts.sql and telegram_central_delivery_outcomes.sql.
-- Immutable Admin decisions for quarantined Central Telegram deliveries.
ALTER TABLE central_telegram_delivery_attempts
  ADD UNIQUE KEY uq_central_attempt_delivery_id (delivery_id, id);

ALTER TABLE central_telegram_deliveries
  MODIFY COLUMN status ENUM('pending','processing','sent','retry_scheduled','failed','skipped','ambiguous','confirmed','retry_authorized')
  NOT NULL DEFAULT 'pending';

CREATE TABLE IF NOT EXISTS central_telegram_reconciliations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  delivery_id BIGINT UNSIGNED NOT NULL,
  attempt_id BIGINT UNSIGNED NOT NULL,
  admin_user_id VARCHAR(20) NOT NULL,
  decision_type ENUM('confirmed_delivered','delivery_not_found','manual_retry_authorized') NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  duplicate_risk_acknowledged TINYINT(1) NOT NULL DEFAULT 0,
  decision_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resulting_state ENUM('confirmed','ambiguous','retry_authorized') NOT NULL,
  correlation_id VARCHAR(128) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_central_reconciliation_attempt_decision (attempt_id, decision_type),
  KEY idx_central_reconciliation_delivery (delivery_id, id),
  KEY idx_central_reconciliation_admin (admin_user_id, decision_at),
  CONSTRAINT fk_central_reconciliation_delivery FOREIGN KEY (delivery_id)
    REFERENCES central_telegram_deliveries(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_central_reconciliation_attempt FOREIGN KEY (delivery_id, attempt_id)
    REFERENCES central_telegram_delivery_attempts(delivery_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_central_reconciliation_admin FOREIGN KEY (admin_user_id)
    REFERENCES users(userid) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
