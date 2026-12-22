// Tests migration classification against isolated structured metadata fixtures.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { main, splitSqlStatements, inspectMigration, CENTRAL_CONTRACTS } = require('../db/migrate');

const config = { host: '127.0.0.1', port: 3306, database: 'project_management_dev', user: 'mecha_dev_migrator', password: 'not-logged-test-secret' };
const clone = value => structuredClone(value);
const migrationFiles = Object.keys(CENTRAL_CONTRACTS);

function schemaFor(fileName, applied = false) {
  const contract = CENTRAL_CONTRACTS[fileName];
  const state = {};
  for (const actualTable of new Set(Object.keys(contract.tables).map(table => table.replace(/_phase2$/, '')))) {
    const baseline = contract.baselines[actualTable];
    const selected = applied ? contract.tables[actualTable] : baseline;
    if (selected) state[actualTable] = clone(selected);
  }
  return state;
}

function metadataConnection({ state = {}, queryFailure = false, malformed = false, failDdlAt = 0, onDdl = () => {} } = {}) {
  const ddl = [];
  let tableQueries = 0;
  const connection = {
    async execute(sql, params) {
      if (queryFailure) throw Object.assign(new Error('metadata unavailable'), { code: 'ER_TEST_METADATA' });
      if (malformed && ++tableQueries === 2) return [{ unexpected: true }];
      const table = params[0];
      const contract = state[table];
      if (sql.includes('information_schema.tables')) return [contract ? [{ engine: contract.engine, table_collation: contract.collation }] : [], []];
      if (sql.includes('information_schema.columns')) return [contract ? contract.columns.map(([column_name,column_type,is_nullable,column_default,extra]) => ({ column_name,column_type,is_nullable,column_default,extra })) : [], []];
      if (sql.includes('information_schema.statistics')) return [contract ? contract.indexes.flatMap(index => index.columns.map((column_name,indexNumber) => ({ index_name:index.name,non_unique:index.unique?0:1,seq_in_index:indexNumber+1,column_name,index_type:index.type,sub_part:index.subParts[indexNumber],collation:index.collations[indexNumber] }))) : [], []];
      if (sql.includes('information_schema.check_constraints')) return [contract ? contract.checks.map((check, index)=>typeof check === 'string' ? {constraint_name:`check_${index}`,check_clause:check} : check) : [], []];
      if (sql.includes('information_schema.table_constraints')) return [contract ? contract.constraints.map(([constraint_name,constraint_type])=>({constraint_name,constraint_type})) : [], []];
      if (sql.includes('information_schema.key_column_usage')) return [contract ? contract.foreignKeys.flatMap(fk => fk.columns.map((column_name,indexNumber) => ({ constraint_name:fk.name,column_name,referenced_table_name:fk.refTable,referenced_column_name:fk.refColumns[indexNumber],ordinal_position:indexNumber+1,update_rule:fk.onUpdate,delete_rule:fk.onDelete }))) : [], []];
      throw new Error(`Unexpected metadata query: ${sql}`);
    },
    async query(sql) {
      ddl.push(sql);
      if (ddl.length === failDdlAt) throw Object.assign(new Error('test DDL failure'), { code: 'ER_TEST_FAILURE' });
      onDdl(sql, state, ddl.length);
      return [{ affectedRows: 1 }, []];
    },
    async end() {},
  };
  return { connection, ddl };
}

function logger() { return { info() {}, error() {} }; }

function mutate(state, table, callback) { callback(state[table]); return state; }

test('SQL splitting preserves semicolons in quoted values and comments', () => {
  assert.deepEqual(splitSqlStatements("-- c;\nCREATE TABLE t (v VARCHAR(10) DEFAULT 'a;b'); /* x; */ ALTER TABLE t ADD x INT;"), ["CREATE TABLE t (v VARCHAR(10) DEFAULT 'a;b')", 'ALTER TABLE t ADD x INT']);
});

test('runner enums and http_status position match the checked-in migration SQL', () => {
  const outcomes=fs.readFileSync(path.join(__dirname,'../db/telegram_central_delivery_outcomes.sql'),'utf8');
  const reconciliation=fs.readFileSync(path.join(__dirname,'../db/telegram_central_reconciliation.sql'),'utf8');
  const status2=outcomes.match(/MODIFY COLUMN status ENUM\(([^)]+)\)/)[1];
  const outcome2=outcomes.match(/MODIFY COLUMN outcome ENUM\(([^)]+)\)/)[1];
  const status3=reconciliation.match(/MODIFY COLUMN status ENUM\(([^)]+)\)/)[1];
  assert.equal(CENTRAL_CONTRACTS['telegram_central_delivery_outcomes.sql'].tables.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1],`enum(${status2})`);
  assert.equal(CENTRAL_CONTRACTS['telegram_central_delivery_outcomes.sql'].tables.central_telegram_delivery_attempts.columns.find(c=>c[0]==='outcome')[1],`enum(${outcome2})`);
  assert.equal(CENTRAL_CONTRACTS['telegram_central_reconciliation.sql'].tables.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1],`enum(${status3})`);
  const attempts=fs.readFileSync(path.join(__dirname,'../db/telegram_central_delivery_attempts.sql'),'utf8');
  assert.match(attempts,/outcome ENUM\([^)]+\).*?,\s*telegram_error_code/);
  const httpColumn=CENTRAL_CONTRACTS['telegram_central_delivery_outcomes.sql'].tables.central_telegram_delivery_attempts.columns.findIndex(c=>c[0]==='http_status');
  const outcomeColumn=CENTRAL_CONTRACTS['telegram_central_delivery_outcomes.sql'].tables.central_telegram_delivery_attempts.columns.findIndex(c=>c[0]==='outcome');
  assert.equal(httpColumn,outcomeColumn+1);
});

test('each migration exact full contract is applied and exact known baseline is unapplied', async () => {
  for (const file of migrationFiles) {
    const baseline = metadataConnection({ state: schemaFor(file) });
    assert.equal(await inspectMigration(baseline.connection, file), 'unapplied', `${file} baseline`);
    const applied = metadataConnection({ state: schemaFor(file, true) });
    assert.equal(await inspectMigration(applied.connection, file), 'applied', `${file} full contract`);
    assert.equal(applied.ddl.length, 0);
  }
});

test('every declared column is required for applied classification', async () => {
  for (const file of migrationFiles) {
    const schema = schemaFor(file, true);
    const tables = Object.keys(CENTRAL_CONTRACTS[file].tables);
    for (const tableAlias of tables) {
      const table = tableAlias.replace(/_phase2$/, '');
      const seen = new Set();
      for (const [column] of CENTRAL_CONTRACTS[file].tables[tableAlias].columns) {
        if (seen.has(column)) continue;
        seen.add(column);
        const altered = clone(schema);
        altered[table].columns = altered[table].columns.filter(item => item[0] !== column);
        assert.notEqual(await inspectMigration(metadataConnection({ state: altered }).connection, file), 'applied', `${file}:${table}.${column}`);
      }
    }
  }
});

test('column definitions, enum order, nullability, defaults, and auto increment are exact', async () => {
  const attempts = 'telegram_central_delivery_attempts.sql';
  const cases = [
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='worker_id')[1]='varchar(99)'; }),
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='worker_id')[2]='YES'; }),
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='claimed_at')[3]="'1970-01-01 00:00:00'"; }),
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='id')[4]=''; }),
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='outcome')[1]="enum('sent','not_started','in_flight','failed','ambiguous','retry_scheduled','lease_expired')"; }),
    state => mutate(state,'central_telegram_delivery_attempts',t => { t.columns.find(c=>c[0]==='outcome')[1] += ",'extra')"; }),
  ];
  for (const change of cases) { const altered=change(schemaFor(attempts,true)); assert.equal(await inspectMigration(metadataConnection({state:altered}).connection,attempts),'ambiguous'); }
});

test('indexes require exact names, uniqueness, and ordered columns', async () => {
  const file='telegram_central_delivery_attempts.sql';
  const cases=[
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes=t.indexes.filter(i=>i.name!=='uq_central_delivery_claim_token');}),
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes.find(i=>i.name==='uq_central_delivery_attempt_number').columns.reverse();}),
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes=t.indexes.filter(i=>i.name!=='idx_central_delivery_attempt_history');}),
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes.find(i=>i.name==='uq_central_delivery_claim_token').unique=false;}),
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes.find(i=>i.name==='uq_central_delivery_claim_token').type='HASH';}),
    state=>mutate(state,'central_telegram_delivery_attempts',t=>{t.indexes.find(i=>i.name==='uq_central_delivery_claim_token').subParts[0]=12;}),
  ];
  for(const [index,change] of cases.entries()){const altered=change(schemaFor(file,true));assert.equal(await inspectMigration(metadataConnection({state:altered}).connection,file),index===0||index===2?'partial':'ambiguous');}
});

test('foreign keys require exact targets, columns, and referential actions', async () => {
  const file='telegram_central_reconciliation.sql';
  const cases=[
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.foreignKeys[0].refTable='users';}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.foreignKeys[0].refColumns=['userid'];}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.foreignKeys[0].onDelete='CASCADE';}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.foreignKeys[0].onUpdate='CASCADE';}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.foreignKeys.pop();}),
  ];
  for(const [index,change] of cases.entries()){const altered=change(schemaFor(file,true));assert.equal(await inspectMigration(metadataConnection({state:altered}).connection,file),index===4?'partial':'ambiguous');}
});

test('table engine, collation, and unexpected columns or indexes prevent applied', async () => {
  const file='telegram_central_reconciliation.sql';
  for(const change of [
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.engine='MyISAM';}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.collation='latin1_swedish_ci';}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.columns.push(['surprise','int(11)','NO','0','']);}),
    state=>mutate(state,'central_telegram_reconciliations',t=>{t.indexes.push({name:'unexpected',unique:false,columns:['id']});}),
  ]){const altered=change(schemaFor(file,true));assert.equal(await inspectMigration(metadataConnection({state:altered}).connection,file),'ambiguous');}
});

test('implicit JSON validation check is part of the delivery baseline contract', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor(file,true);
  state.central_telegram_deliveries.checks=[];
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'partial');
  state.central_telegram_deliveries.checks=['json_valid(payload)','unexpected(payload)'];
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
});

test('CHECK metadata deduplicates only identical constraint identity and expression pairs', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor(file,true);
  state.central_telegram_deliveries.checks=[
    {constraint_name:'payload_check',check_clause:'json_valid(`payload`)'},
    {constraint_name:'payload_check',check_clause:'json_valid(`payload`)'}
  ];
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'applied');
  state.central_telegram_deliveries.checks.push({constraint_name:'other_check',check_clause:'json_valid(payload)'});
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
  state.central_telegram_deliveries.checks=[{constraint_name:'payload_check',check_clause:'json_valid(payload)'},{constraint_name:'payload_check',check_clause:'payload IS NOT NULL'}];
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
});

test('malformed CHECK metadata fails closed', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor(file,true);
  state.central_telegram_deliveries.checks=[{constraint_name:'payload_check'}];
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
});

test('Reconciliation includes MariaDB implicit composite foreign-key index', async () => {
  const state=schemaFor('telegram_central_reconciliation.sql',true);
  const table=state.central_telegram_reconciliations;
  assert.deepEqual(table.indexes.find(item=>item.name==='fk_central_reconciliation_attempt'),{
    name:'fk_central_reconciliation_attempt',unique:false,type:'BTREE',columns:['delivery_id','attempt_id'],subParts:[null,null],collations:['A','A']
  });
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_reconciliation.sql'),'applied');
  table.indexes=table.indexes.filter(item=>item.name!=='fk_central_reconciliation_attempt');
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_reconciliation.sql'),'partial');
});

test('Attempts and Outcomes remain applied after exact Reconciliation schema evolution', async () => {
  const state=schemaFor('telegram_central_reconciliation.sql',true);
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_delivery_attempts.sql'),'applied');
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_delivery_outcomes.sql'),'applied');
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_reconciliation.sql'),'applied');
  state.central_telegram_delivery_attempts.indexes.pop();
  assert.equal(await inspectMigration(metadataConnection({state}).connection,'telegram_central_delivery_attempts.sql'),'ambiguous');
});

test('attempts remains applied after exact Outcomes schema evolution', async () => {
  const file='telegram_central_delivery_attempts.sql';
  const state=schemaFor('telegram_central_delivery_outcomes.sql',true);
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'applied');
  state.central_telegram_delivery_attempts.columns.pop();
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
  const unexpected=schemaFor('telegram_central_delivery_outcomes.sql',true);
  unexpected.central_telegram_deliveries.columns.push(['unexpected','int(11)','NO','0','']);
  assert.equal(await inspectMigration(metadataConnection({state:unexpected}).connection,file),'ambiguous');
});

test('outcomes accepts the exact Attempts-era baseline', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor('telegram_central_delivery_attempts.sql',true);
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'unapplied');
  assert.equal(await inspectMigration(metadataConnection({state:schemaFor(file,true)}).connection,file),'applied');
  state.central_telegram_delivery_attempts.columns.pop();
  assert.equal(await inspectMigration(metadataConnection({state}).connection,file),'ambiguous');
});

test('dependent baselines remain unapplied when prerequisite tables are absent', async () => {
  const outcomes='telegram_central_delivery_outcomes.sql';
  const reconciliation='telegram_central_reconciliation.sql';
  assert.equal(await inspectMigration(metadataConnection({state:schemaFor(outcomes)}).connection,outcomes),'unapplied');
  assert.equal(await inspectMigration(metadataConnection({state:schemaFor(reconciliation)}).connection,reconciliation),'unapplied');
});

test('reconciliation follows the effective applied dependency baseline', async () => {
  const file='telegram_central_reconciliation.sql';
  const routingOnly=schemaFor(file);
  assert.equal(await inspectMigration(metadataConnection({state:routingOnly}).connection,file),'unapplied');
  const attemptsApplied=schemaFor('telegram_central_delivery_attempts.sql',true);
  assert.equal(await inspectMigration(metadataConnection({state:attemptsApplied}).connection,file),'unapplied');
  const outcomesApplied=schemaFor('telegram_central_delivery_outcomes.sql',true);
  assert.equal(await inspectMigration(metadataConnection({state:outcomesApplied}).connection,file),'unapplied');
  assert.equal(await inspectMigration(metadataConnection({state:schemaFor(file,true)}).connection,file),'applied');
});

test('dependent partial or unexpected own schema is not hidden by absent prerequisites', async () => {
  const outcomes='telegram_central_delivery_outcomes.sql';
  const partial=schemaFor(outcomes);
  partial.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1]=CENTRAL_CONTRACTS[outcomes].tables.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1];
  assert.equal(await inspectMigration(metadataConnection({state:partial}).connection,outcomes),'partial');
  const reconciliation='telegram_central_reconciliation.sql';
  const unexpected=schemaFor(reconciliation);
  unexpected.central_telegram_deliveries.columns.push(['unexpected','int(11)','NO','0','']);
  assert.equal(await inspectMigration(metadataConnection({state:unexpected}).connection,reconciliation),'ambiguous');
});

test('dependent applied schema is not accepted when prerequisite contract is absent', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor(file,true);
  const fake=metadataConnection({state});
  const result=await main({fileName:file,config,createConnection:async()=>fake.connection,logger:logger()});
  assert.equal(result.state,'dependency_blocked');
  assert.equal(fake.ddl.length,0);
});

test('Phase 2 and Phase 3 partially applied known changes are partial; unknown states are ambiguous', async () => {
  const p2='telegram_central_delivery_outcomes.sql';
  const partial2=schemaFor(p2); partial2.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1]=CENTRAL_CONTRACTS[p2].tables.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1];
  assert.equal(await inspectMigration(metadataConnection({state:partial2}).connection,p2),'partial');
  const p3='telegram_central_reconciliation.sql'; const partial3=schemaFor(p3); partial3.central_telegram_reconciliations=clone(CENTRAL_CONTRACTS[p3].tables.central_telegram_reconciliations);
  assert.equal(await inspectMigration(metadataConnection({state:partial3}).connection,p3),'partial');
  const incompleteAttempts=schemaFor('telegram_central_delivery_attempts.sql',true); incompleteAttempts.central_telegram_delivery_attempts.columns.pop();
  assert.equal(await inspectMigration(metadataConnection({state:incompleteAttempts}).connection,'telegram_central_delivery_attempts.sql'),'partial');
  const unknown= schemaFor(p2,true); unknown.central_telegram_deliveries.columns.find(c=>c[0]==='status')[1]="enum('sent','pending')";
  assert.equal(await inspectMigration(metadataConnection({state:unknown}).connection,p2),'ambiguous');
});

test('metadata errors and malformed result sets classify ambiguous', async () => {
  const file='telegram_central_delivery_attempts.sql';
  assert.equal(await inspectMigration(metadataConnection({queryFailure:true}).connection,file),'ambiguous');
  assert.equal(await inspectMigration(metadataConnection({malformed:true,state:schemaFor(file,true)}).connection,file),'ambiguous');
});

test('checksum drift blocks before connection and does not expose SQL', async () => {
  const file='telegram_central_delivery_attempts.sql'; const sql=fs.readFileSync(path.join(__dirname,'../db',file),'utf8'); let connections=0;
  const result=await main({fileName:file,config,readMigrationFile:()=>`${sql}\n-- drift`,createConnection:async()=>{connections++;throw new Error('must not connect');},logger:logger()});
  assert.equal(result.state,'checksum_drift'); assert.equal(connections,0);
});

test('fully applied dependent migration is not accepted when its prerequisite chain is incomplete', async () => {
  const file='telegram_central_delivery_outcomes.sql';
  const state=schemaFor(file,true);
  const fake=metadataConnection({state});
  const result=await main({fileName:file,config,createConnection:async()=>fake.connection,logger:logger()});
  assert.equal(result.state,'dependency_blocked');
  assert.equal(fake.ddl.length,0);
});

test('dependent migration is blocked when prerequisite contract is incomplete', async () => {
  const fake=metadataConnection({state:schemaFor('telegram_central_delivery_outcomes.sql')});
  const result=await main({fileName:'telegram_central_delivery_outcomes.sql',config,createConnection:async()=>fake.connection,logger:logger()});
  assert.equal(result.state,'dependency_blocked'); assert.equal(fake.ddl.length,0);
});
