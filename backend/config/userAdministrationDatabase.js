// backend/config/userAdministrationDatabase.js — Loads isolated local user-administration credentials.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const CONFIG_PATH = path.resolve(__dirname, '..', '.env.user-admin');
const KEYS = Object.freeze(['DB_USER_ADMIN_HOST', 'DB_USER_ADMIN_PORT', 'DB_USER_ADMIN_NAME', 'DB_USER_ADMIN_USER', 'DB_USER_ADMIN_PASSWORD']);

function invalid() { const error = new Error('User administration database configuration is invalid'); error.code = 'USER_ADMIN_CONFIG_INVALID'; return error; }
function validateUserAdministrationTarget(target) {
  if (!target || (target.host !== '127.0.0.1' && target.host !== 'localhost') || target.database !== 'project_management_dev' || target.user !== 'mecha_user_admin' || !/^\d+$/.test(String(target.port)) || !Number.isSafeInteger(Number(target.port)) || Number(target.port) !== 3306) throw invalid();
  return 3306;
}
function parseUserAdministrationConfig(source = {}) {
  if (!source || typeof source !== 'object' || Object.keys(source).some((key) => !KEYS.includes(key))) throw invalid();
  if (KEYS.some((key) => typeof source[key] !== 'string' || source[key].trim() === '')) throw invalid();
  if (source.DB_USER_ADMIN_HOST !== '127.0.0.1' && source.DB_USER_ADMIN_HOST !== 'localhost') throw invalid();
  if (source.DB_USER_ADMIN_USER !== 'mecha_user_admin' || source.DB_USER_ADMIN_NAME !== 'project_management_dev') throw invalid();
  const port = validateUserAdministrationTarget({ host: source.DB_USER_ADMIN_HOST, port: source.DB_USER_ADMIN_PORT, database: source.DB_USER_ADMIN_NAME, user: source.DB_USER_ADMIN_USER });
  return { host: '127.0.0.1', port, database: source.DB_USER_ADMIN_NAME, user: source.DB_USER_ADMIN_USER, password: source.DB_USER_ADMIN_PASSWORD };
}
function loadUserAdministrationConfig({ configPath = CONFIG_PATH } = {}) {
  let source;
  try { source = dotenv.parse(fs.readFileSync(configPath)); } catch { throw invalid(); }
  return parseUserAdministrationConfig(source);
}
module.exports = { CONFIG_PATH, KEYS, parseUserAdministrationConfig, loadUserAdministrationConfig, validateUserAdministrationTarget };
