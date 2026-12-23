// backend/config/seedDatabase.js — Loads seed-only credentials for the explicit destructive seed command
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { validateDatabaseTarget } = require('./databaseTarget');

const CONFIG_PATH = path.resolve(__dirname, '..', '.env.seed');
const KEYS = Object.freeze([
  'DB_SEED_HOST',
  'DB_SEED_PORT',
  'DB_SEED_NAME',
  'DB_SEED_USER',
  'DB_SEED_PASSWORD',
]);
const OPTIONAL_KEYS = Object.freeze(['SEED_PASSWORD']);

function configError(field) {
  const error = new Error(`Seed configuration requires a valid ${field}`);
  error.code = 'SEED_CONFIG_INVALID';
  return error;
}

function parseSeedConfig(source = {}) {
  for (const key of KEYS) {
    if (typeof source[key] !== 'string' || source[key].trim() === '') throw configError(key);
  }
  let port;
  try {
    port = validateDatabaseTarget({
      host: source.DB_SEED_HOST,
      port: source.DB_SEED_PORT,
      database: source.DB_SEED_NAME,
      user: source.DB_SEED_USER,
    }, 'seed');
  } catch (error) {
    const field = Object.keys(source).find((key) => error.message.includes(key)) || 'DB_SEED target';
    throw configError(field);
  }
  return {
    host: source.DB_SEED_HOST,
    port,
    database: source.DB_SEED_NAME,
    user: source.DB_SEED_USER,
    password: source.DB_SEED_PASSWORD,
    employeePassword: typeof source.SEED_PASSWORD === 'string' ? source.SEED_PASSWORD : '',
  };
}

function loadSeedConfig({ processEnv = process.env, configPath = CONFIG_PATH } = {}) {
  let fileValues = {};
  try {
    fileValues = dotenv.parse(fs.readFileSync(configPath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw configError('DB_SEED configuration file');
  }
  const source = {};
  for (const key of [...KEYS, ...OPTIONAL_KEYS]) source[key] = processEnv[key] ?? fileValues[key];
  return parseSeedConfig(source);
}

module.exports = { parseSeedConfig, loadSeedConfig };
