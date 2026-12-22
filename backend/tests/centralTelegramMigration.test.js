// Guards the Central routing migration against destructive schema operations.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Central routing migration is additive and enforces per-event/destination idempotency', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../db/telegram_central_routing.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS central_telegram_destinations/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS central_telegram_event_route_settings/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS central_telegram_event_routes/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS central_telegram_deliveries/);
  assert.match(sql, /UNIQUE KEY uq_central_delivery_event_destination \(event_id, destination_id\)/);
  assert.match(sql, /chat_id_snapshot[\s\S]*message_thread_id_snapshot[\s\S]*bot_version_snapshot/);
  assert.doesNotMatch(sql, /\b(DROP|TRUNCATE|DELETE|ALTER)\s+TABLE\b/i);
  assert.doesNotMatch(sql, /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?telegram_(?:bots|links|deliveries)/i);
});

test('Central attempt migration is additive and does not fabricate legacy history', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../db/telegram_central_delivery_attempts.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS central_telegram_delivery_attempts/);
  assert.match(sql, /UNIQUE KEY uq_central_delivery_attempt_number \(delivery_id, attempt_number\)/);
  assert.match(sql, /UNIQUE KEY uq_central_delivery_claim_token \(claim_token\)/);
  assert.match(sql, /FOREIGN KEY \(delivery_id\)[\s\S]*ON DELETE RESTRICT ON UPDATE RESTRICT/);
  assert.doesNotMatch(sql, /^\s*(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER)\s+/im);
  assert.doesNotMatch(sql, /token_ciphertext|authorization|message_body|response_body/i);
});


test('Central delivery outcome migration adds ambiguous without rewriting historical rows', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../db/telegram_central_delivery_outcomes.sql'), 'utf8');
  assert.match(sql, /MODIFY COLUMN status ENUM\([\s\S]*'ambiguous'/);
  assert.match(sql, /ADD COLUMN http_status SMALLINT UNSIGNED NULL/);
  assert.match(sql, /permanent_failure.*retryable_failure/);
  assert.doesNotMatch(sql, /^\s*(INSERT|UPDATE|DELETE|DROP|TRUNCATE)\s+/im);
});
