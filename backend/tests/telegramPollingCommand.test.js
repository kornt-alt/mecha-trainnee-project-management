// backend/tests/telegramPollingCommand.test.js — Verifies the explicit polling-only command.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runPollingWorker } = require('../scripts/runTelegramPollingWorker');

test('polling command opts into polling only without touching configuration files', async () => {
  const originalPolling = process.env.TELEGRAM_POLLING_WORKER_ENABLED;
  const originalDelivery = process.env.TELEGRAM_DELIVERY_WORKER_ENABLED;
  let started = false;
  try {
    await runPollingWorker(async () => {
      started = true;
      assert.equal(process.env.TELEGRAM_POLLING_WORKER_ENABLED, 'true');
      assert.equal(process.env.TELEGRAM_DELIVERY_WORKER_ENABLED, 'false');
    });
    assert.equal(started, true);
  } finally {
    if (originalPolling === undefined) delete process.env.TELEGRAM_POLLING_WORKER_ENABLED;
    else process.env.TELEGRAM_POLLING_WORKER_ENABLED = originalPolling;
    if (originalDelivery === undefined) delete process.env.TELEGRAM_DELIVERY_WORKER_ENABLED;
    else process.env.TELEGRAM_DELIVERY_WORKER_ENABLED = originalDelivery;
  }
});

test('importing polling command does not start worker runtime', () => {
  assert.equal(typeof runPollingWorker, 'function');
  assert.equal(require.cache[require.resolve('../worker')], undefined);
});
