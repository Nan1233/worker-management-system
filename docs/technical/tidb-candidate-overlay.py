from pathlib import Path
import re
def replace(path,old,new):
    p=Path(path); s=p.read_text()
    assert s.count(old)==1,(path,old,s.count(old))
    p.write_text(s.replace(old,new))
p='backend/migrations/062_gc_machine_participation_intervals.sql'
for table in ['production_temp_machine_lines','production_report_machine_lines']:
    replace(p,f"ALTER TABLE {table}\n  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code,\n  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;",f"ALTER TABLE {table}\n  ADD COLUMN participation_start_at DATETIME(3) NULL AFTER machine_code;\nALTER TABLE {table}\n  ADD COLUMN participation_end_at DATETIME(3) NULL AFTER participation_start_at;")
p='backend/tests/integration/harness.js'
old="await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_worker_request, DROP INDEX idx_ktc_gc_group, DROP INDEX idx_ktc_mai_group, DROP COLUMN ktc_gc_group_prefix, DROP COLUMN ktc_mai_group_prefix');"
new="for (const ddl of ['DROP INDEX idx_ktc_worker_request','DROP INDEX idx_ktc_gc_group','DROP INDEX idx_ktc_mai_group','DROP COLUMN ktc_gc_group_prefix','DROP COLUMN ktc_mai_group_prefix']) await connection.query('ALTER TABLE production_reports_temp '+ddl);"
replace(p,old,new)
replace(p,"await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group, ADD INDEX idx_ktc_gc_group (ktc_gc_group_prefix,worker_id)');","await connection.query('ALTER TABLE production_reports_temp DROP INDEX idx_ktc_gc_group');\n        await connection.query('ALTER TABLE production_reports_temp ADD INDEX idx_ktc_gc_group (ktc_gc_group_prefix,worker_id)');")
p='backend/controllers/dashboardController.js'
replace(p,"FROM production_reports r LEFT JOIN production_report_machine_lines ml ON r.id=ml.report_id AND NOT (r.process_id IN (7,8,60002,60003) OR r.process_id IN (SELECT id FROM processes WHERE process_code IN ('XLBV','SX3'))) WHERE r.status","FROM production_reports r LEFT JOIN processes product_process ON product_process.id=r.process_id LEFT JOIN production_report_machine_lines ml ON r.id=ml.report_id AND NOT (r.process_id IN (7,8,60002,60003) OR COALESCE(product_process.process_code IN ('XLBV','SX3'),0)) WHERE r.status")
# Inventory all active migrations and archived bootstrap DDL for review.
for p in sorted(Path('backend/migrations').glob('*.sql')):
    print(p, 'multi-action candidates:',len(re.findall(r',\\s*(?:ADD|DROP|MODIFY|CHANGE)\\s+(?:COLUMN|INDEX|KEY)',p.read_text(),re.I)))

# Test-only SQL fault injection. The real driver executes a failing statement
# on the original connection; production modules and transaction APIs unchanged.
helper = r"""'use strict';
const assert = require('node:assert/strict');
const mysql = require('mysql2');
let active = false;
function armSqlFault(table, verb, predicate = () => true) {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.match(process.env.KTC_IT_DB_NAME || '', /^ktc_it_/);
  assert.equal(process.env.KTC_IT_DB_HOST, '127.0.0.1');
  assert.equal(active, false);
  const proto = mysql.Connection.prototype;
  const original = proto.query;
  let hits = 0;
  const pattern = new RegExp('^\\s*' + verb + '\\s+' + (verb === 'INSERT' ? 'INTO\\s+' : '') + '`?' + table + '`?\\b', 'i');
  function wrapped(sql, values, cb) {
    const raw = typeof sql === 'string' ? sql : sql?.sql;
    const formatted = typeof raw === 'string' ? mysql.format(raw, Array.isArray(values) ? values : sql?.values) : '';
    if (pattern.test(formatted) && predicate(formatted)) {
      hits++;
      const broken = raw.replace(new RegExp('\\b' + table + '\\b', 'i'), 'ktc_test_injected_missing_table');
      return original.call(this, typeof sql === 'string' ? broken : {...sql, sql:broken}, values, cb);
    }
    return original.apply(this, arguments);
  }
  active = true;
  proto.query = wrapped;
  return () => { proto.query = original; active = false; assert.ok(hits > 0, 'fault must reach real SQL write'); };
}
module.exports = { armSqlFault };
"""
# Python raw literal above contains JS regex escapes.
Path('backend/tests/integration/sqlFaultInjection.cjs').write_text(helper)
for file in ['manual-process-lifecycle.http.test.js','task15-security.http.test.js']:
    p=Path('backend/tests/integration')/file
    s=p.read_text()
    import re
    specs={'can_runtime_audit_failure':('activity_logs','INSERT',''),
           'ep_runtime_audit_failure':('activity_logs','INSERT',", sql => sql.includes('CREATE_REPORT') && sql.includes('ep-active-audit-fault')"),
           'can_proposal_transition_failure':('report_edit_proposals','UPDATE',''),
           'ep_proposal_transition_failure':('report_edit_proposals','UPDATE',''),
           'sec_audit_fail':('activity_logs','INSERT','')}
    for name,(table,verb,predicate) in specs.items():
        pattern=r'await db\.query\("CREATE TRIGGER '+name+r'[^\n]*"\);'
        s,n=re.subn(pattern,lambda _:f"const restore_{name}=require('./sqlFaultInjection.cjs').armSqlFault('{table}','{verb}'{predicate});",s)
        if n:
            assert n==1
            old=f"await db.query('DROP TRIGGER {name}');"
            assert s.count(old)==1
            s=s.replace(old,f"restore_{name}();")
    assert 'CREATE TRIGGER' not in s
    p.write_text(s)

# TRACE must reach the actual HTTP server, not Fetch's forbidden-method guard.
p='scripts/runtimeSecurityAudit.cjs'
replace(p,"  const response = await fetch(`\${BASE}\${path}`, {".replace('\\$','$'),"""  if (init.method === 'TRACE') {
    const url = new URL(BASE + path);
    const transport = require(url.protocol === 'https:' ? 'node:https' : 'node:http');
    return new Promise((resolve,reject) => {
      const request = transport.request(url,{method:'TRACE',timeout:7000},response => {
        response.resume();
        resolve({status:response.statusCode});
      });
      request.on('error',reject);
      request.on('timeout',()=>request.destroy(new Error('TRACE timeout')));
      request.end();
    });
  }
  const response = await fetch(`\${BASE}\${path}`, {""".replace('\\$','$'))

# Restore uses target metadata: JSON objects need JSON serialization, generated
# columns must be recomputed by the engine rather than inserted.
p='backend/scripts/restoreDatabaseBackupIntoTarget.js'
replace(p,"    const columns=Object.keys(buffer[0]);\n    if(buffer.some((row)=>Object.keys(row).join('\\0')!==columns.join('\\0'))) throw new Error(`BACKUP_ROW_SHAPE_MISMATCH:${currentTable}`);","""    const originalColumns=Object.keys(buffer[0]);
    if(buffer.some((row)=>Object.keys(row).join('\\0')!==originalColumns.join('\\0'))) throw new Error(`BACKUP_ROW_SHAPE_MISMATCH:${currentTable}`);
    const [metadata]=await connection.query('SELECT COLUMN_NAME, DATA_TYPE, GENERATION_EXPRESSION FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?',[currentTable]);
    const byName=new Map(metadata.map(c=>[c.COLUMN_NAME,c]));
    if(originalColumns.some(c=>!byName.has(c))) throw new Error('BACKUP_UNKNOWN_COLUMN:'+currentTable);
    const columns=originalColumns.filter(c=>!byName.get(c).GENERATION_EXPRESSION);
""")
replace(p,"    const values=buffer.flatMap((row)=>columns.map((c)=>row[c]));","""    const values=buffer.flatMap(row=>columns.map(c=>{
      const value=row[c];
      if(value===null) return null;
      if(byName.get(c).DATA_TYPE==='json') return JSON.stringify(value);
      if(value && value.type==='Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
      return value;
    }));""")
# Preserve JSON scalar vs SQL NULL and avoid driver-specific JSON parsing.
p='backend/scripts/createDatabaseBackup.js'
replace(p,"      let offset=0,count=0;","""      const [metadata]=await connection.query('SELECT COLUMN_NAME, DATA_TYPE FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=? ORDER BY ORDINAL_POSITION',[table]);
      const quote=c=>'`'+c.replace(/`/g,'``')+'`';
      const projection=metadata.map(c=>c.DATA_TYPE==='json'?'CAST('+quote(c.COLUMN_NAME)+' AS CHAR) AS '+quote(c.COLUMN_NAME):quote(c.COLUMN_NAME)).join(',');
      let offset=0,count=0;""")
replace(p,"SELECT * FROM \`${table.replace(/`/g,'``')}\` LIMIT ? OFFSET ?","SELECT ${projection} FROM \`${table.replace(/`/g,'``')}\` LIMIT ? OFFSET ?")
# New backups explicitly identify JSON text encoding; old V1 backups remain readable.
replace(p,"format:'KTC_DB_JSONL_GZIP_V1',created_at","format:'KTC_DB_JSONL_GZIP_V1',json_encoding:'sql-text',created_at")
p='backend/scripts/restoreDatabaseBackupIntoTarget.js'
replace(p,"let currentTable=null, buffer=[];","let currentTable=null, buffer=[], jsonEncoding=null;")
replace(p,"if(byName.get(c).DATA_TYPE==='json') return JSON.stringify(value);","if(byName.get(c).DATA_TYPE==='json') return jsonEncoding==='sql-text' ? value : JSON.stringify(value);")
replace(p,"if(item.type==='schema') schemas.set(item.table,item.create_sql);","if(item.type==='meta') jsonEncoding=item.json_encoding;\n      if(item.type==='schema') schemas.set(item.table,item.create_sql);")
