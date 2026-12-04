'use strict';
// Extract only canonical CREATE TABLE statements; never execute canonical seed or DROP DATABASE.
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../../backend/database/KTC_FULL_DATABASE_CANONICAL_20260817.sql'),'utf8');
const tables=[...source.matchAll(/^CREATE TABLE IF NOT EXISTS [a-zA-Z0-9_]+ \([\s\S]*?^\)[^;\n]*;/gm)].map(m=>m[0]);
if(tables.length<45)throw Error('Incomplete canonical table extraction: '+tables.length);
const names=tables.map(s=>s.match(/^CREATE TABLE IF NOT EXISTS (\w+)/)[1]);
if(new Set(names).size!==names.length)throw Error('Duplicate table definitions');
for(const name of ['users','workers','user_sessions','manager_processes','production_reports','production_reports_temp','production_formula_settings'])if(!names.includes(name))throw Error('Missing '+name);
for(const ddl of tables)if(/\b(?:DROP DATABASE|CREATE DATABASE|USE worker_management|INSERT INTO|CREATE USER|GRANT)\b/i.test(ddl))throw Error('Unexpected non-schema statement');
const sql='-- Disposable schema only; no master seed or accounts.\nSET FOREIGN_KEY_CHECKS=0;\n'+tables.join('\n\n')+'\nSET FOREIGN_KEY_CHECKS=1;\n';
const out=process.argv[2];if(!out)throw Error('Output path required');fs.writeFileSync(out,sql,{flag:'wx'});console.log('Extracted tables: '+tables.length);
