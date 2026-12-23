// Tests static migration contracts without connecting to any database.
'use strict';

const assert = require('assert');
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { migrationInfo, splitStatements, normalizeIndexRows, INDEX_CONTRACTS } = require('./migrate');

const dir = path.join(__dirname, 'migrations');
const files = fs.readdirSync(dir).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();

test('every migration has exactly one DDL statement', () => {
  assert.deepStrictEqual(files.map((file) => splitStatements(fs.readFileSync(path.join(dir, file), 'utf8')).length), files.map(() => 1));
  files.forEach((file) => assert.match(migrationInfo(file).sql, /^(CREATE|ALTER)\s+/i));
});


test('semicolons inside line comments do not split migration SQL', () => {
  assert.deepStrictEqual(splitStatements('-- comment; still comment\nCREATE TABLE sample (id INT);'), ['CREATE TABLE sample (id INT)']);
  assert.match(migrationInfo('000_schema_migrations.sql').sql, /^CREATE TABLE schema_migrations/);
});

test('migration versions are unique and immutable checksums are stable', () => {
  const infos = files.map(migrationInfo);
  assert.strictEqual(new Set(infos.map((info) => info.version)).size, infos.length);
  infos.forEach((info) => assert.strictEqual(info.checksum, migrationInfo(info.file).checksum));
});

test('all index-bearing migrations have complete contracts', () => {
  ['000', '001', '003', '005', '006', '008', '009', '010'].forEach((version) => {
    assert.ok(INDEX_CONTRACTS[version]);
    Object.values(INDEX_CONTRACTS[version].indexes).forEach((parts) => parts.forEach(([column, unique]) => {
      assert.ok(column);
      assert.ok(unique === 0 || unique === 1);
    }));
  });
});

test('migration runner loads database settings without requiring JWT_SECRET', () => {
  const result = spawnSync(process.execPath, ['-e', "process.env.JWT_SECRET = ''; require('./db/migrate')"], { cwd: path.join(__dirname, '..'), env: { ...process.env, JWT_SECRET: '' }, encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
});

test('index metadata comparison is independent of row ordering and rejects wrong definitions', () => {
  const expected = [['PRIMARY', 0, 1, 'id', 'A', null, 'BTREE'], ['idx', 1, 1, 'task_id', 'A', null, 'BTREE']];
  const reversed = [expected[1], expected[0]];
  assert.deepStrictEqual(normalizeIndexRows(reversed), normalizeIndexRows(expected));
  const incorrect = [['PRIMARY', 0, 1, 'wrong_id', 'A', null, 'BTREE'], expected[1]];
  assert.notDeepStrictEqual(normalizeIndexRows(incorrect), normalizeIndexRows(expected));
});
