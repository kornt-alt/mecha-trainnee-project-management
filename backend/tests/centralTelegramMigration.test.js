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
