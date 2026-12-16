'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const blob = b => crypto.createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const policy = {
 '028_report_edit_proposals.sql':['6db1b94c81e1c230fdf96a1f25e4abcda1480396','guarded-create'],
 '060_remove_product_aliases.sql':['8f4ab7087704f012c8d42cd3a132544dbda6342c','destructive'],
 '061_gc_product_calculation_policy.sql':['ef43afadb52423154a2e967320cfe196985802d8','upsert'],
 '062_gc_machine_participation_intervals.sql':['a021a83f9ae3518fb26fafa537a09e6daa0251ca','replay-sensitive'],
 '063_can_kg_quantity_precision.sql':['3632d8cf242c1d85e9581a729188ea772c3b0b5a','modify-precondition'],
 '064_gc_kqd_first_enabled.sql':['2711407d8d276e0c3674d135469f1f2c84697508','guarded-add'],
 '065_gc_independent_accounting.sql':['6387939c81014929f4409cc52d64ebb634078782','replay-sensitive'],
 '066_gc_worker_group_version.sql':['ccb83c008fff03bf24967394096b089ccdd3c22a','replay-sensitive'],
 '067_manual_idempotency_lookup_indexes.sql':['0aee1b5d3ac879f41bc8188a163a22880b5fa959','manual-dynamic']
};
function classify(sql) {
 let clean='', manual=false, i=0;
 while(i<sql.length){
  const c=sql[i], n=sql[i+1];
  if(c==='#'||(c==='-'&&n==='-'&&/\s/.test(sql[i+2]||' '))){
   let j=sql.indexOf('\n',i); if(j<0)j=sql.length;
   manual ||= /MANUAL ONLY/i.test(sql.slice(i,j)); i=j; clean+=' '; continue;
  }
  if(c==='/'&&n==='*'){
   const j=sql.indexOf('*/',i+2); if(j<0||/[!+]/.test(sql[i+2]))throw Error('unsupported or malformed comment');
   manual ||= /MANUAL ONLY/i.test(sql.slice(i,j)); i=j+2; clean+=' '; continue;
  }
  if(c==="'"||c==='"'||c.charCodeAt(0)===96){
   let closed=false; i++;
   while(i<sql.length){if(sql[i]==='\\'){i+=2;continue;}if(sql[i]===c){if(sql[i+1]===c){i+=2;continue;}i++;closed=true;break;}i++;}
   if(!closed)throw Error('unterminated quote');clean+=' @ ';continue;
  }
  clean+=c;i++;
 }
 const statements=clean.toUpperCase().split(';').map(s=>s.trim()).filter(Boolean);
 if(!statements.length||!clean.trim().endsWith(';'))throw Error('empty or unterminated statement');
 const flags=new Set();
 for(const s of statements){
  if(/^(DROP|TRUNCATE|DELETE)\b/.test(s)||/^ALTER\s+TABLE\b[\s\S]*\bDROP\b/.test(s))flags.add('destructive');
  else if(/^(PREPARE|EXECUTE|DEALLOCATE)\b/.test(s))flags.add(manual?'manual-dynamic':'unclassified');
  else if(/^ALTER\s+TABLE\b/.test(s)){
   if(/\bMODIFY\s+COLUMN\b/.test(s))flags.add('modify-precondition');
   else if(/\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS\b)\S/.test(s))flags.add('replay-sensitive');
   else if(/\bADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b/.test(s))flags.add('guarded-add');
   else flags.add('unclassified');
  }else if(/^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\b/.test(s))flags.add('guarded-create');
  else if(/^INSERT\b[\s\S]*\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/.test(s))flags.add('upsert');
  else if(/^UPDATE\b/.test(s))flags.add('data-update');
  else if(/^SET\b/.test(s)&&manual)flags.add('manual-dynamic');
  else flags.add('unclassified');
 }
 return [...flags];
}
function audit(dir){
 const m=JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
 const names=m.migrations;
 if(!Array.isArray(names)||names.length!==44||m.latestVersion!==names.length||m.latestMigration!==names.at(-1))throw Error('manifest metadata mismatch');
 if(blob(fs.readFileSync(path.join(dir,'manifest.json')))!=='f1032d386a8734131ca11dfc77bccd597cd74314')throw Error('unclassified manifest change');
 const ids=names.map(n=>{if(!/^\d{3}_[a-z0-9_]+\.sql$/.test(n))throw Error('malformed name');return Number(n.slice(0,3));});
 if(ids.some((n,i)=>i&&n<=ids[i-1]))throw Error('duplicate or unordered manifest');
 const files=fs.readdirSync(dir).filter(n=>n.endsWith('.sql')).sort();
 if(files.length!==Object.keys(policy).length)throw Error('missing or unclassified SQL inventory');
 const classifications=files.map(name=>{
  if(!Object.hasOwn(policy,name))throw Error('unclassified file '+name);
  const b=fs.readFileSync(path.join(dir,name));
  const flags=classify(b.toString('utf8'));
  if(blob(b)!==policy[name][0]||flags.includes('unclassified')||!flags.includes(policy[name][1]))throw Error('unclassified change '+name);
  return {name,flags,execution:'OPERATOR_ONLY'};
 });
 return {manifestEntries:names.length,present:files.length,historicalMissing:names.filter(n=>!files.includes(n)),baseline:'canonical schema contract, not manifest',classifications};
}
module.exports={audit,classify};
if(require.main===module)console.log(JSON.stringify(audit(path.join(__dirname,'../migrations')),null,2));
