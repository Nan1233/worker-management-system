'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const ts=require('typescript');
const source=fs.readFileSync(path.join(__dirname,'../src/pages/admin/Workers.tsx'),'utf8');
const ast=ts.createSourceFile('Workers.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
const names=new Set(['roleText','normalizeProcessName','resolveProcessIds','validatePersonnelForm','buildPersonnelBody','buildPersonnelDetail','buildPersonnelFallback']);
const nodes=ast.statements.filter(n=>(ts.isFunctionDeclaration(n)&&names.has(n.name?.text))||(ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>names.has(d.name.getText(ast)))));
assert.equal(nodes.length,7);
const display=fs.readFileSync(path.join(__dirname,'../src/utils/personnelDisplay.ts'),'utf8');
const opts={compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}};
const displayExports={};
new Function('exports',ts.transpileModule(display,opts).outputText)(displayExports);
const compiled=ts.transpileModule(nodes.map(n=>n.getText(ast)).join('\n'),opts).outputText;
const {validatePersonnelForm:validate,buildPersonnelBody:body,buildPersonnelDetail:detail,buildPersonnelFallback:fallback}=new Function('processIds',compiled+'\nreturn {validatePersonnelForm,buildPersonnelBody,buildPersonnelDetail,buildPersonnelFallback};')(displayExports.processIds);
const processes=[{id:1,process_name:'Gia công'},{id:2,process_name:'Mài'}];
const form={role:'worker',username:'  abc ',full_name:' Tên ',password:'123456',worker_code:' 0059 ',phone:' 123 ',department:'Sản xuất',position:'Công nhân',training_percent:'0',process_ids:[1,2],status:'active'};
test('personnel validation retains error precedence, process membership and training boundaries',()=>{
 assert.equal(validate(form,processes),null);
 assert.match(validate({...form,username:' ',password:''},processes),/họ tên/);
 assert.match(validate({...form,password:'123'},processes),/tối thiểu 6/);
 assert.match(validate({...form,id:7,password:'123'},processes),/ít nhất 6/);
 assert.match(validate({...form,process_ids:[99]},processes),/công đoạn hợp lệ/);
 assert.match(validate({...form,worker_code:' '},processes),/mã công nhân/);
 for(const value of ['','-1','101','NaN'])assert.match(validate({...form,training_percent:value},processes),/học việc/);
 assert.equal(validate({...form,training_percent:'100'},processes),null);
 assert.equal(validate({...form,role:'lead',worker_code:'',training_percent:''},processes),null);
});
test('personnel payload preserves worker code zeros, zero training and all assignment aliases',()=>{
 assert.deepEqual(body(form),{username:'abc',full_name:'Tên',status:'active',process_ids:[1,2],processes:[1,2],processIds:[1,2],role:'worker',department:'Sản xuất',position:'Công nhân',password:'123456',training_percent:0,worker_code:'0059',phone:'123'});
 const edit=body({...form,id:7,password:'',role:'manager',status:'inactive'});
 assert.equal(edit.status,'inactive');assert.equal(edit.role,'manager');
 for(const key of ['password','worker_code','phone','training_percent'])assert.equal(Object.hasOwn(edit,key),false);
});
test('personnel hydration retains IDs, named assignments, zero training and fallback status',()=>{
 const person={id:7,role:'worker',username:'abc',full_name:'Tên',worker_code:'0059',training_percent:0,process_ids:[1],status:'inactive'};
 const result=detail({...person,process_ids:[99],process_names:'Mài',status:'active'},person,processes);
 assert.deepEqual(result.process_ids,[2]);assert.equal(result.training_percent,'0');assert.equal(result.status,'inactive');assert.equal(result.password,'');assert.equal(result.worker_code,'0059');
 assert.deepEqual(detail({...person,process_ids:[99],process_names:''},person,processes).process_ids,[1]);
 assert.deepEqual(fallback(person,processes),{id:7,role:'worker',username:'abc',password:'',full_name:'Tên',worker_code:'0059',phone:'',department:'Sản xuất',position:'Công nhân',training_percent:'0',process_ids:[1],status:'inactive'});
});
test('personnel retains permission gates, API operations, stale-response fences and capacity limits',()=>{
 for(const text of ['can("USER_CREATE")','can("USER_EDIT")','if (!isAdmin || !canEdit || person.role !== "worker" || actionBusy) return','if (!canEdit || person.role !== "worker" || actionBusy) return','if(!canEdit || actionBusy || person.status !== "active") return','if(seq !== editSeqRef.current) return','if (modal.id) await api.put(`/users/${modal.id}`, body)','else await api.post("/users", { ...body, password: modal.password })','capacity.managerCount < 1','capacity.leadCount < 3','selectedIds.includes(processId)','if (!modal.id && modal.role === "worker") void load(false, true)'])assert.ok(source.includes(text),text);
 console.log('TASK16_ADMIN_WORKERS_FORM_PARITY_PASS');
});
