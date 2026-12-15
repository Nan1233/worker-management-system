'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

test('extracted disposable notifications table matches required runtime columns',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ktc-rc-schema-'));
 const output=path.join(dir,'disposable.sql');
 try{
  const script=path.resolve(__dirname,'../scripts/zero-cost/extract-synthetic-schema.cjs');
  execFileSync(process.execPath,[script,output],{encoding:'utf8',timeout:10000});
  const sql=fs.readFileSync(output,'utf8');
  const match=sql.match(/CREATE TABLE IF NOT EXISTS notifications \([\s\S]*?\n\);/);
  assert.ok(match,'Missing notifications DDL');
  for(const column of ['link_url','entity_type','entity_id']){
   assert.match(match[0],new RegExp(String.raw`\b`+column+String.raw`\b`));
  }
  assert.match(match[0],/idx_notification_entity/);
  assert.doesNotMatch(sql,/\b(?:DROP DATABASE|CREATE DATABASE|CREATE USER|GRANT)\b/i);
  assert.doesNotMatch(sql,/\bINSERT INTO\b/i);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
