// backend/services/gitWebhook.js — แยกผู้ให้บริการ git / ตรวจลายเซ็น / แปลง payload push / หาเลขงานในข้อความ commit (pure)
//
// รองรับ GitHub · GitLab · Gitea · generic (ระบบอื่นที่เซ็น HMAC-SHA256 แบบ GitHub) — ใช้ใน routes/integrations.js
// รูปแบบอ้างงานในข้อความ commit: "#T-12" หรือ "task-12" / "task #12" / "task 12" (ไม่สนตัวพิมพ์เล็ก-ใหญ่)
'use strict';

const crypto = require('crypto');

const detectProvider = (headers) => {
  if (headers['x-github-event']) return 'github';
  if (headers['x-gitlab-event']) return 'gitlab';
  if (headers['x-gitea-event']) return 'gitea';
  return 'generic';
};

// ชนิด event: push / ping / อื่น ๆ
const eventOf = (provider, headers, body) => {
  if (provider === 'github') return headers['x-github-event'];
  if (provider === 'gitea') return headers['x-gitea-event'];
  if (provider === 'gitlab') return /push/i.test(headers['x-gitlab-event'] || '') ? 'push' : String(headers['x-gitlab-event'] || '');
  return body?.commits ? 'push' : 'ping';
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const hmac = (secret, raw) => crypto.createHmac('sha256', secret).update(raw || Buffer.alloc(0)).digest('hex');

// GitHub: X-Hub-Signature-256 = sha256=<hex> · Gitea: X-Gitea-Signature = <hex>
// GitLab: X-Gitlab-Token = ความลับตรง ๆ (ไม่ใช่ HMAC) · generic: X-Signature-256 = sha256=<hex>
const verify = (provider, headers, rawBody, secret) => {
  if (!secret) return false;
  if (provider === 'gitlab') return safeEqual(headers['x-gitlab-token'], secret);
  const expected = hmac(secret, rawBody);
  if (provider === 'gitea') return safeEqual(headers['x-gitea-signature'], expected);
  const header = provider === 'github' ? headers['x-hub-signature-256'] : headers['x-signature-256'];
  return safeEqual(header, `sha256=${expected}`);
};

// → { repoFullName, commits: [{ sha, message, url, author, timestamp }] }
const normalizePush = (provider, body) => {
  const b = body || {};
  const repoFullName = provider === 'gitlab'
    ? (b.project?.path_with_namespace || '')
    : (b.repository?.full_name || b.repository?.path_with_namespace || '');
  const commits = (Array.isArray(b.commits) ? b.commits : []).map((c) => ({
    sha: String(c.id || c.sha || ''),
    message: String(c.message || ''),
    url: String(c.url || ''),
    author: String(c.author?.name || c.author?.username || ''),
    timestamp: c.timestamp || null,
  })).filter((c) => c.sha);
  return { repoFullName: String(repoFullName).toLowerCase(), commits };
};

const TASK_REF = /(?:#T-|\btask[-#\s]?#?)(\d+)\b/gi;
const extractTaskIds = (message) => {
  const ids = new Set();
  for (const match of String(message || '').matchAll(TASK_REF)) {
    ids.add(Number(match[1]));
    if (ids.size >= 10) break;
  }
  return [...ids];
};

// ข้อความความคิดเห็นที่บันทึกในงาน
const commentText = (commit) => {
  const firstLine = commit.message.split('\n')[0].slice(0, 300);
  return `[commit ${commit.sha.slice(0, 7)}] ${firstLine}${commit.author ? ` — ${commit.author}` : ''}${commit.url ? `\n${commit.url}` : ''}`;
};

module.exports = { detectProvider, eventOf, verify, normalizePush, extractTaskIds, commentText, hmac };
