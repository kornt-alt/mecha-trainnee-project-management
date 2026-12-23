// backend/config/migrationDatabase.js — Loads migration-only credentials for explicit schema commands
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');
const { validateDatabaseTarget } = require('./databaseTarget');

const CONFIG_PATH = path.resolve(__dirname, '..', '.env.migration');
const KEYS = Object.freeze([
  'DB_MIGRATION_HOST',
  'DB_MIGRATION_PORT',
  'DB_MIGRATION_NAME',
  'DB_MIGRATION_USER',
  'DB_MIGRATION_PASSWORD',
]);
const TEST_KEYS = Object.freeze([
  'DB_MIGRATION_TEST_HOST',
  'DB_MIGRATION_TEST_PORT',
  'DB_MIGRATION_TEST_NAME',
  'DB_MIGRATION_TEST_USER',
  'DB_MIGRATION_TEST_PASSWORD',
]);

function configError(field) {
  const error = new Error(`Migration configuration requires a valid ${field}`);
  error.code = 'MIGRATION_CONFIG_INVALID';
  return error;
}

function parseMigrationConfig(source = {}) {
  for (const key of KEYS) {
    if (typeof source[key] !== 'string' || source[key].trim() === '') throw configError(key);
  }
  let port;
  try {
    port = validateDatabaseTarget({
      host: source.DB_MIGRATION_HOST,
      port: source.DB_MIGRATION_PORT,
      database: source.DB_MIGRATION_NAME,
      user: source.DB_MIGRATION_USER,
    }, 'migration');
  } catch (error) {
    const field = Object.keys(source).find((key) => error.message.includes(key)) || 'DB_MIGRATION target';
    throw configError(field);
  }
  return {
    host: source.DB_MIGRATION_HOST,
    port,
    database: source.DB_MIGRATION_NAME,
    user: source.DB_MIGRATION_USER,
    password: source.DB_MIGRATION_PASSWORD,
  };
}

function loadMigrationConfig({ processEnv = process.env, configPath = CONFIG_PATH } = {}) {
  let fileValues = {};
  try {
    fileValues = dotenv.parse(fs.readFileSync(configPath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw configError('DB_MIGRATION configuration file');
  }
  const source = {};
  for (const key of KEYS) source[key] = processEnv[key] ?? fileValues[key];
  return parseMigrationConfig(source);
}

function parseMigrationTestConfig(source = {}) {
  for (const key of TEST_KEYS) {
    if (typeof source[key] !== 'string' || source[key].trim() === '') throw configError(key);
  }
  let port;
  try {
    port = validateDatabaseTarget({
      host: source.DB_MIGRATION_TEST_HOST,
      port: source.DB_MIGRATION_TEST_PORT,
      database: source.DB_MIGRATION_TEST_NAME,
      user: source.DB_MIGRATION_TEST_USER,
    }, 'migrationTest');
  } catch {
    throw configError('DB_MIGRATION_TEST target');
  }
  return { host: source.DB_MIGRATION_TEST_HOST, port, database: source.DB_MIGRATION_TEST_NAME, user: source.DB_MIGRATION_TEST_USER, password: source.DB_MIGRATION_TEST_PASSWORD };
}

function loadMigrationTestConfig({ processEnv = process.env, configPath = path.resolve(__dirname, '..', '.env.migration-test') } = {}) {
  let fileValues = {};
  try {
    fileValues = dotenv.parse(fs.readFileSync(configPath));
  } catch (error) {
    if (error.code !== 'ENOENT') throw configError('DB_MIGRATION_TEST configuration file');
  }
  const source = {};
  for (const key of TEST_KEYS) source[key] = processEnv[key] ?? fileValues[key];
  return parseMigrationTestConfig(source);
}

module.exports = { parseMigrationConfig, loadMigrationConfig, parseMigrationTestConfig, loadMigrationTestConfig };
