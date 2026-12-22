-- Additive Central Telegram routing and outbox schema. Existing Telegram tables remain untouched.
CREATE TABLE IF NOT EXISTS central_telegram_destinations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  display_name VARCHAR(120) NOT NULL,
  chat_id VARCHAR(32) NOT NULL,
  message_thread_id BIGINT UNSIGNED NOT NULL,
  description VARCHAR(500) NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  destination_version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_central_destination_group_topic (chat_id, message_thread_id),
  KEY idx_central_destination_enabled (is_enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


CREATE TABLE IF NOT EXISTS central_telegram_event_route_settings (
  event_type VARCHAR(64) NOT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS central_telegram_event_routes (
  event_type VARCHAR(64) NOT NULL,
  destination_id BIGINT UNSIGNED NOT NULL,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (event_type, destination_id),
  KEY idx_central_route_destination (destination_id),
  CONSTRAINT fk_central_route_destination FOREIGN KEY (destination_id)
    REFERENCES central_telegram_destinations(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS central_telegram_deliveries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_id VARCHAR(150) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  destination_id BIGINT UNSIGNED NOT NULL,
  destination_name_snapshot VARCHAR(120) NOT NULL,
  chat_id_snapshot VARCHAR(32) NOT NULL,
  message_thread_id_snapshot BIGINT UNSIGNED NOT NULL,
  destination_version_snapshot INT UNSIGNED NOT NULL,
  bot_version_snapshot INT UNSIGNED NOT NULL,
  payload JSON NOT NULL,
  status ENUM('pending','processing','sent','retry_scheduled','failed','skipped') NOT NULL DEFAULT 'pending',
  attempt_count INT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts INT UNSIGNED NOT NULL DEFAULT 5,
  next_retry_at DATETIME NULL,
  lease_owner VARCHAR(100) NULL,
  lease_expires_at DATETIME NULL,
  last_error_category VARCHAR(64) NULL,
  last_error_message VARCHAR(255) NULL,
  telegram_message_id VARCHAR(32) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  delivered_at DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_central_delivery_event_destination (event_id, destination_id),
  KEY idx_central_delivery_claim (status, next_retry_at, lease_expires_at, id),
  KEY idx_central_delivery_created (created_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS central_telegram_unrouted_events (
  event_id VARCHAR(150) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  reason VARCHAR(64) NOT NULL DEFAULT 'NO_ENABLED_ROUTE',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (event_id, event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
