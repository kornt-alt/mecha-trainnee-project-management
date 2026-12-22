// backend/services/telegramPollingWorker.js — Multi-Bot Telegram Long Polling Worker
//
// Does NOT auto-start on import. Call start() / stop() explicitly.
// Polls up to five Bots per worker instance with per-Bot DB leases (60s),
// and durable offset advancement only after processStartUpdate commits.
'use strict';

const crypto = require('crypto');
const os = require('os');
const defaultPool = require('../db/pool');
const defaultApiClient = require('./telegramApiClient');
const defaultCrypto = require('../utils/telegramTokenCrypto');
const { createTelegramLinkService } = require('./telegramLinkService');

const DEFAULT_LONG_POLL_TIMEOUT_SEC = 20;
const DEFAULT_HTTP_TIMEOUT_MS = 25000;
const DEFAULT_LEASE_SECONDS = 60;
const DEFAULT_MAX_CONCURRENT_BOTS = 5;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const MAX_BACKOFF_MS = 300000;
const GLOBAL_MAX_CONCURRENT_BOTS = 5;

function createTelegramPollingWorker(deps = {}) {
  const query = deps.query || defaultPool.query;
  const execute = deps.execute || defaultPool.execute;
  const withTx = deps.withTx || defaultPool.withTx;
  const getUpdates = deps.getUpdates || defaultApiClient.getUpdates;
  const decryptTelegramToken = deps.decryptTelegramToken || defaultCrypto.decryptTelegramToken;
  const processStartUpdate = deps.processStartUpdate || createTelegramLinkService(deps).processStartUpdate;

  const workerId = deps.workerId || `${os.hostname()}:${process.pid}:${crypto.randomUUID()}`;
  const longPollTimeoutSec = deps.longPollTimeoutSec ?? DEFAULT_LONG_POLL_TIMEOUT_SEC;
  const httpTimeoutMs = deps.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const leaseSeconds = deps.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
  const maxConcurrentBots = Math.min(deps.maxConcurrentBots ?? DEFAULT_MAX_CONCURRENT_BOTS, 5);
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const shutdownTimeoutMs = deps.shutdownTimeoutMs ?? 30000;
  const onError = typeof deps.onError === 'function' ? deps.onError : () => {};

  function reportError(error, phase) {
    try { onError(error, phase); } catch { /* Error reporting must not create an unhandled worker rejection. */ }
  }

  let timer = null;
  let running = false;
  let stopping = false;
  let inFlightPromise = null;
  let stopPromise = null;
  const backoffUntil = new Map(); // botId -> timestampMs
  const backoffAttempts = new Map(); // botId -> count

  function scheduleBackoff(botId, retryAfterSec = null) {
    if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
      const delaySec = Math.max(1, Math.min(300, Math.ceil(retryAfterSec)));
      backoffUntil.set(botId, Date.now() + delaySec * 1000);
      return delaySec;
    }
    const prev = backoffAttempts.get(botId) || 0;
    const next = prev + 1;
    backoffAttempts.set(botId, next);
    const delayMs = Math.min(5000 * Math.pow(2, next - 1), MAX_BACKOFF_MS);
    backoffUntil.set(botId, Date.now() + delayMs);
    return Math.ceil(delayMs / 1000);
  }

  function clearBackoff(botId) {
    backoffUntil.delete(botId);
    backoffAttempts.delete(botId);
  }

  async function claimActiveBots() {
    if (stopping) return [];
    return withTx(async (conn) => {
      const [gateRows] = await conn.execute(
        `SELECT id FROM telegram_bots ORDER BY id ASC LIMIT 1 FOR UPDATE`
      );
      if (gateRows.length === 0 || stopping) return [];

      const [countRows] = await conn.execute(
        `SELECT COUNT(*) AS active_count
         FROM telegram_bots
         WHERE poll_lease_expires_at > NOW()`
      );
      const activeCount = Number(countRows[0]?.active_count) || 0;
      const availableSlots = Math.min(maxConcurrentBots, GLOBAL_MAX_CONCURRENT_BOTS - activeCount);
      if (availableSlots <= 0) return [];

      const [candidates] = await conn.execute(
        `SELECT id
         FROM telegram_bots
         WHERE status = 'active'
           AND (poll_lease_expires_at IS NULL OR poll_lease_expires_at < NOW())
         ORDER BY id ASC
         LIMIT ?`,
        [availableSlots]
      );

      const claimed = [];
      for (const row of candidates) {
        if (stopping) break;
        const until = backoffUntil.get(row.id);
        if (until && Date.now() < until) continue;

        const [res] = await conn.execute(
          `UPDATE telegram_bots
           SET poll_locked_by = ?,
               poll_lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
           WHERE id = ?
             AND status = 'active'
             AND (poll_lease_expires_at IS NULL OR poll_lease_expires_at < NOW())`,
          [workerId, leaseSeconds, row.id]
        );
        if (res.affectedRows === 1) {
          const [rows] = await conn.execute(
            `SELECT id, userid, bot_id, bot_username, bot_version, last_update_id, token_ciphertext, token_iv, token_tag
             FROM telegram_bots
             WHERE id = ?`,
            [row.id]
          );
          if (rows[0]) claimed.push(rows[0]);
        }
      }
      return claimed;
    });
  }

  async function releaseLease(botId) {
    await execute(
      `UPDATE telegram_bots
       SET poll_locked_by = NULL,
           poll_lease_expires_at = NULL
       WHERE id = ? AND poll_locked_by = ?`,
      [botId, workerId]
    ).catch(() => {});
  }

  async function deferLease(botId, delaySeconds) {
    const [result] = await execute(
      `UPDATE telegram_bots
       SET poll_lease_expires_at = DATE_ADD(NOW(), INTERVAL ? SECOND)
       WHERE id = ?
         AND poll_locked_by = ?
         AND poll_lease_expires_at > NOW()`,
      [delaySeconds, botId, workerId]
    );
    return result.affectedRows === 1;
  }

  async function pollBot(bot) {
    let keepLeaseForCooldown = false;
    try {
      const token = decryptTelegramToken({
        ciphertext: bot.token_ciphertext,
        iv: bot.token_iv,
        tag: bot.token_tag,
      });

      const res = await getUpdates(token, {
        offset: bot.last_update_id,
        timeout: longPollTimeoutSec,
        limit: 50,
        timeoutMs: httpTimeoutMs,
      });

      if (!res.ok) {
        const delaySeconds = res.permanent
          ? scheduleBackoff(bot.id, MAX_BACKOFF_MS / 1000)
          : scheduleBackoff(bot.id, res.retryAfter);
        // Keep a bounded shared cooldown in the lease so other worker instances do not retry immediately.
        keepLeaseForCooldown = await deferLease(bot.id, delaySeconds);
        return;
      }

      clearBackoff(bot.id);

      const updates = [...res.updates].sort((a, b) => Number(a.update_id) - Number(b.update_id));
      for (const update of updates) {
        if (stopping) break;
        if (
          typeof update?.update_id !== 'number' ||
          !Number.isSafeInteger(update.update_id) ||
          update.update_id < 0 ||
          !Number.isSafeInteger(update.update_id + 1)
        ) {
          scheduleBackoff(bot.id);
          break;
        }

        // Re-verify bot status, version, and lease before processing
        const [checkRows] = await query(
          `SELECT id, bot_version, status
           FROM telegram_bots
           WHERE id = ? AND poll_locked_by = ? AND poll_lease_expires_at > NOW()`,
          [bot.id, workerId]
        );
        const current = checkRows[0];
        if (!current || current.status !== 'active' || Number(current.bot_version) !== Number(bot.bot_version)) {
          break;
        }

        await processStartUpdate({
          botId: bot.id,
          botVersion: bot.bot_version,
          pollingContext: { workerId, shouldContinue: () => !stopping },
          update,
        });

        const nextOffset = update.update_id + 1;
        const [advRes] = await execute(
          `UPDATE telegram_bots
           SET last_update_id = ?
           WHERE id = ?
             AND bot_version = ?
             AND status = 'active'
             AND poll_locked_by = ?
             AND poll_lease_expires_at > NOW()
             AND last_update_id < ?`,
          [nextOffset, bot.id, bot.bot_version, workerId, nextOffset]
        );

        if (advRes.affectedRows === 0) {
          // Lost lease or bot changed; stop processing batch
          break;
        }
      }
    } catch {
      scheduleBackoff(bot.id);
    } finally {
      if (!keepLeaseForCooldown) await releaseLease(bot.id);
    }
  }

  function pollOnce() {
    if (stopping) return Promise.resolve(0);
    if (inFlightPromise) return Promise.resolve(0);
    const run = (async () => {
      const bots = await claimActiveBots();
      if (stopping) return 0;
      await Promise.all(bots.map((b) => pollBot(b)));
      return bots.length;
    })();
    let trackedRun;
    trackedRun = run.finally(() => {
      if (inFlightPromise === trackedRun) inFlightPromise = null;
    });
    inFlightPromise = trackedRun;
    return trackedRun;
  }

  function start() {
    if (stopping) return false;
    if (running) return true;
    stopPromise = null;
    running = true;
    timer = setInterval(() => {
      if (running && !stopping) pollOnce().catch((error) => reportError(error, 'poll_tick'));
    }, pollIntervalMs);
    return true;
  }

  function stop() {
    if (stopPromise) return stopPromise;
    stopping = true;
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    stopPromise = (async () => {
      const drain = inFlightPromise ? inFlightPromise.catch(() => {}) : Promise.resolve();
      let timeoutHandle;
      const drained = await Promise.race([
        drain.then(() => true),
        new Promise((resolve) => { timeoutHandle = setTimeout(() => resolve(false), shutdownTimeoutMs); }),
      ]);
      clearTimeout(timeoutHandle);

      const releaseOwnedLeases = () => execute(
        `UPDATE telegram_bots
         SET poll_locked_by = NULL,
             poll_lease_expires_at = NULL
         WHERE poll_locked_by = ?`,
        [workerId]
      ).catch(() => {});

      if (drained) {
        await releaseOwnedLeases();
        return true;
      }

      reportError(new Error('Polling shutdown drain timed out; leases remain fenced until in-flight work ends'), 'shutdown_timeout');
      void drain.then(releaseOwnedLeases);
      return false;
    })();
    return stopPromise;
  }


  return {
    workerId,
    pollOnce,
    start,
    stop,
  };
}

module.exports = {
  createTelegramPollingWorker,
};
