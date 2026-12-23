-- One isolated credential record for the centrally managed Telegram Bot.
CREATE TABLE IF NOT EXISTS central_telegram_bot_config (
  singleton_id       TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  bot_id             VARCHAR(32)      NOT NULL,
  bot_username       VARCHAR(100)     NOT NULL,
  display_name       VARCHAR(255)     NULL,
  token_ciphertext   VARCHAR(512)     NULL,
  token_iv           VARCHAR(64)      NULL,
  token_tag          VARCHAR(64)      NULL,
  connection_status ENUM('connected', 'disconnected') NOT NULL DEFAULT 'connected',
  bot_version        INT UNSIGNED     NOT NULL DEFAULT 1,
  created_at         DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_central_telegram_bot_singleton CHECK (singleton_id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
