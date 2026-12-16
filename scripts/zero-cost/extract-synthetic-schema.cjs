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
// The canonical snapshot predates notification deep links. Only enrich the
// disposable fixture: never run migrations or repair a real database here.
const notificationIndex=names.indexOf('notifications');
if(notificationIndex<0)throw Error('Missing notifications table');
for(const [column,definition] of [
 ['link_url','VARCHAR(1000) NULL'],
 ['entity_type','VARCHAR(80) NULL'],
 ['entity_id','BIGINT NULL'],
]){
 if(new RegExp('\\b'+column+'\\b','i').test(tables[notificationIndex]))continue;
 const anchor=/\n\s*is_read\s+TINYINT/i;
 if(!anchor.test(tables[notificationIndex]))throw Error('Unexpected notifications DDL');
 tables[notificationIndex]=tables[notificationIndex].replace(anchor,'\n  '+column+' '+definition+',\n  is_read TINYINT');
}
if(!/\bidx_notification_entity\b/i.test(tables[notificationIndex])){
 const anchor=/\n\s*KEY idx_notification_user/i;
 if(!anchor.test(tables[notificationIndex]))throw Error('Missing notifications index anchor');
 tables[notificationIndex]=tables[notificationIndex].replace(anchor,'\n  KEY idx_notification_entity (entity_type, entity_id),\n  KEY idx_notification_user');
}
// Mirror migration 064's structural contract for custom synthetic initializers.
// No production seed/update is needed: synthetic products default to disabled.
const migration064=fs.readFileSync(path.resolve(__dirname,'../../backend/migrations/064_gc_kqd_first_enabled.sql'),'utf8');
const gcColumn=migration064.match(/^ALTER TABLE product_standards ADD COLUMN IF NOT EXISTS (gc_kqd_first_enabled TINYINT NOT NULL DEFAULT 0);$/m);
if(!gcColumn)throw Error('Unexpected migration 064 column contract');
const standardIndex=names.indexOf('product_standards');
if(!/\bgc_kqd_first_enabled\b/i.test(tables[standardIndex])){
 const anchor=/\n\s*PRIMARY KEY \(id\),/;
 if(!anchor.test(tables[standardIndex]))throw Error('Unexpected product_standards DDL');
 tables[standardIndex]=tables[standardIndex].replace(anchor,'\n  '+gcColumn[1]+',\n  PRIMARY KEY (id),');
}
const sql='-- Disposable schema only; no master seed or accounts.\nSET FOREIGN_KEY_CHECKS=0;\n'+tables.join('\n\n')+'\nSET FOREIGN_KEY_CHECKS=1;\n';
const out=process.argv[2];if(!out)throw Error('Output path required');fs.writeFileSync(out,sql,{flag:'wx'});console.log('Extracted tables: '+tables.length);
