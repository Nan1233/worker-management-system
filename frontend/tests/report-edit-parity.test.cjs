'use strict';
// Edit form must build the SAME payload as the create form and must not send read-only aggregates
// for approved multi-machine reports.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const src = path.join(__dirname, '..', 'src');
const read = (rel) => fs.readFileSync(path.join(src, rel), 'utf8');
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 'commonjs', target: 'es2020', esModuleInterop: true, resolveJsonModule: true } }).outputText, f);
const { buildProductionReportPayload: build } = require(path.join(src, 'pages/worker/processReportSubmission.ts'));
const cfg = require(path.join(src, 'pages/worker/processPageConfig.ts'));
const { buildApprovedMachineNotePatch, isApprovedMachineReport } = require(path.join(src, 'utils/approvedMachineEditPatch.ts'));

const line = (c, p, h) => ({ ...cfg.createEmptyMachineLine(), machineCode: c, productCode: p, hours: String(h), minutes: '0', okQuantity: '100', ngQuantity: '2', deductions: { ...cfg.initialDeduction }, selectedDeductions: [], selectedDefects: ['x'], defects: { x: '2' }, standardOutputPerHour: 500 });
const base = () => ({
  clientRequestId: null, processId: 1, extraData: {}, operationType: 'CUT', isCutLongProcess: true, usesAnyMachine: true, usesMultiMachineLines: true, usesSingleMachine: false,
  form: { ...cfg.initialForm, workDate: '2026-10-23', shift: 'A', workerCode: 'W1', actualHours: '0', actualMinutes: '0', actualTime: '0:00', deductionTime: '0:00', totalTime: '0:00' },
  machineLines: [line('M05', 'P1', 2), line('M06', 'P2', 3)], machineOptions: [], productOptions: [], activeNgOptions: [{ key: 'x', id: 11, code: 'X', label: 'Vỡ' }],
  deductions: { ...cfg.initialDeduction }, activeDeductionOptions: [],
});

test('GC multi-machine: parent time is 0 only when processCode GC is passed (create parity)', () => {
  const create = build({ ...base(), processCode: 'GC', isCvkMode: false });
  const withoutCode = build(base());
  assert.equal(Number(create.actual_time), 0);
  assert.notEqual(Number(withoutCode.actual_time), 0, 'documents the bug: edit without processCode wrote parent time');
});

test('WorkerReportEditV2 passes processCode and isCvkMode and uses the controlled form as payload input', () => {
  const edit = read('pages/worker/WorkerReportEditV2.tsx');
  const quality = read('pages/worker/components/ProcessQualitySection.tsx');
  assert.match(edit, /processCode: capabilities\.processCode, isCvkMode,/);
  assert.match(edit, /<ProcessQualitySection(?:(?!\/>)[\s\S])*?controlledTtOk/);
  assert.match(quality, /controlledTtOk \? \{ value: form\.ttOk \}/);
  assert.match(edit, /form: \{ \.\.\.currentForm,/);
  assert.doesNotMatch(edit, /payload\.tt_ok\s*=|document\.querySelector<HTMLInputElement>\("#ttOk/);
});

test('manual edit payload uses current OK (90, 35, zero) and preserves NG and process contract', () => {
  for (const [original, changed] of [[100,90],[40,35],[100,0]]) {
    const args = base();
    const originalForm = { ...args.form, ttOk: String(original), ttNg: '2', actualOutput: String(original+2), productName: '0603', standardOutput: '80', x:'2' };
    const currentForm = { ...originalForm, ttOk: String(changed), actualOutput: String(changed+2) };
    const result = build({ ...args, processId:6, processCode:'XLBV', isCvkMode:false, isCutLongProcess:false, usesAnyMachine:false, usesMultiMachineLines:false, usesSingleMachine:false, machineLines:[], form:currentForm });
    assert.equal(result.tt_ok, changed);
    assert.equal(result.tt_ng, 2);
    assert.equal(result.actual_output, changed+2);
    assert.equal(result.process_code, 'XLBV');
    assert.equal(result.operation_mode, 'MANUAL');
    assert.equal(Number(originalForm.ttOk), original);
  }
});

test('approved multi-machine patch only carries permitted fields', () => {
  const patch = buildApprovedMachineNotePatch({ note: ' ghi chú ', reason: ' lý do ', updatedAt: '2026-10-23 10:00:00' });
  assert.deepEqual(Object.keys(patch).sort(), ['expected_updated_at', 'note', 'reason']);
  for (const k of ['tt_ok', 'tt_ng', 'actual_output', 'actual_time', 'total_time', 'deduction_time', 'defects', 'deductions', 'machine_no', 'product_name', 'standard_output', 'machine_lines']) assert.equal(k in patch, false);
  assert.equal(patch.reason, 'lý do');
  assert.equal(isApprovedMachineReport('approved', 'MACHINE'), true);
  assert.equal(isApprovedMachineReport('pending', 'MACHINE'), false);
  assert.equal(isApprovedMachineReport('approved', 'MANUAL'), false);
});

test('edit form: no silent returns, no extra status card, shared sections only', () => {
  const edit = read('pages/worker/WorkerReportEditV2.tsx');
  assert.doesNotMatch(edit, /Đã tải dữ liệu báo cáo/);
  assert.match(edit, /getWorkerEditWindow\(report\)\.editable/);
  assert.match(edit, /validateMachineLines\(/);
  assert.match(edit, /TEMP_REPORT_VERSION_CONFLICT/);
  assert.match(edit, /\{!usesMultiMachineLines && <ProcessTimeDeductionSection/);
  assert.match(edit, /if \(approvedMachineNoteOnly\)/);
  assert.match(edit, /approvedGcDuration&&machineLines\.map[\s\S]*?Giờ tham gia thực tế máy[\s\S]*?max="12"/);
  assert.match(edit, /const approvedGcDuration=approvedMachineNoteOnly&&capabilities\.processCode==="GC"/);
  assert.match(edit, /<fieldset disabled=\{readOnly \|\| approvedMachineNoteOnly \|\| approvedMaiDoQuantity\}/);
  const duration = read('pages/worker/workerReportGcDuration.ts');
  assert.match(edit, /import \{ buildApprovedGcDurationEdits \} from "\.\/workerReportGcDuration"/);
  assert.match(edit, /if\(approvedGcDuration\)\{\s*const edits = buildApprovedGcDurationEdits\(machineLines, sourceLines\);\s*if \(!edits\) \{setError\("Thời lượng máy không hợp lệ"\);return;\}\s*payload\.machine_lines=edits;/);
  assert.match(duration, /const edits=machineLines\.map[\s\S]*?sourceLines\.find\(\(item\)=>Number\(item\.id\)===Number\(line\.id\)\)[\s\S]*?if\(edits\.some\(line=>!Number\.isSafeInteger\(line\.id\)\|\|line\.id<=0\|\|!Number\.isFinite\(line\.machine_time_hours\)\|\|line\.machine_time_hours<=0\|\|line\.machine_time_hours>12\)\) return null;\s*return edits;/);
  assert.match(duration, /id:Number\(line\.id\),machine_time_hours:Number\(line\.hours\|\|0\)\+Number\(line\.minutes\|\|0\)\/60\+Number\(raw\?\.deduction_time_hours\?\?0\)/);
  assert.match(edit, /Array\.isArray\(payload\.machine_lines\) && payload\.machine_lines\.length === 0\) delete payload\.machine_lines/);
});

test('worker detail is read-only before edit route mounts', () => {
  const edit = read('pages/worker/WorkerReportEditV2.tsx');
  assert.match(edit, /const readOnly = !pathname\.endsWith\("\/edit"\)/);
  assert.match(edit, /qualityLocked=\{readOnly \|\| usesMultiMachineLines\}/);
  assert.match(edit, /if \(!report \|\| readOnly \|\| savingRef.current \|\| groupSaved\) return/);
});


test('active Worker history detail route renders approved GC PRODUCT historical KPI values', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const Module = require('node:module');
  const file = path.join(src,'pages/worker/ProductionDetail.tsx');
  const loaded = new Module(file,module);
  loaded.filename=file;
  loaded.paths=Module._nodeModulePaths(path.dirname(file));
  let report={status:'approved',process_code:'GC',operation_mode:'MANUAL',total_time:5,actual_time:4,deduction_time:1,
    standard_output:100,training_percent_snapshot:50,training_percent:100,actual_output:200,tt_ok:185,tt_ng:15,kqd_tuot:5};
  const componentFile=path.join(path.dirname(file),'XlbvSavedSupplement.tsx');
  const component=new Module(componentFile,module);
  component.filename=componentFile;
  component.paths=Module._nodeModulePaths(path.dirname(componentFile));
  component._compile(ts.transpileModule(fs.readFileSync(componentFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,componentFile);
  const originalRequire=loaded.require.bind(loaded);
  // Exercise the actual route wrapper with the same read-only supplement
  // callback contract as WorkerReportEditV2, without mounting its network effects.
  loaded.require=id=>id==='./WorkerReportEditV2' ? {__esModule:true,default:({reportSupplement})=>React.createElement('main',null,reportSupplement(report))}
    : id==='./XlbvSavedSupplement' ? component.exports : id==='./WorkerReportEditCallout' ? {__esModule:true,default:()=>null} : originalRequire(id);
  loaded._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
  const html=renderToStaticMarkup(React.createElement(loaded.exports.default));
  assert.match(html,/data-testid="worker-approved-gc-kpi"/);
  for(const [label,value] of [['TT định mức','200'],['Tổng sản lượng','200'],['Sản lượng OK','185'],['Sản lượng NG','15'],['% năng suất','100%'],['Học việc','50%']]){
    assert.ok(html.includes(label+'</span><strong>'+value+'</strong>'),label+' must display '+value);
  }
  const render = () => renderToStaticMarkup(React.createElement(loaded.exports.default));
  const original=report;
  for(const patch of [{process_code:'MAI'},{operation_mode:'MACHINE'},{status:'pending'}]){
    report={...original,...patch};
    assert.doesNotMatch(render(),/<section[^>]*data-testid="worker-approved-gc-kpi"/);
  }
  // Same four runs as the disposable HTTP and real workbook fixture.
  for(const [net,cut,rate,ok,ng] of [[2,.25,100,90,10],[1,.25,120,50,5],[1,.25,100,40,5],[2,.5,120,100,10]]){
    report={...original,process_code:'MAI',operation_mode:'MACHINE',total_time:net+cut,actual_time:net,deduction_time:cut,standard_output:rate,tt_ok:ok,tt_ng:ng,actual_output:ok+ng,machine_lines:[{machine_time_hours:net+cut,deduction_time_hours:cut,standard_output:rate}]};
    const mai=render(),plan=net*rate*.5;
    assert.match(mai,/<section[^>]*data-testid="worker-approved-mai-kpi"/);
    const format=v=>Number(v).toLocaleString('vi-VN',{maximumFractionDigits:2});
    for(const [label,value] of [['TT định mức',format(plan)],['Tổng sản lượng',format(ok+ng)],['Sản lượng OK',format(ok)],['Sản lượng NG',format(ng)],['% năng suất',format((ok+ng)/plan*100)+'%'],['Học việc','50%']])assert.ok(mai.includes(label+'</span><strong>'+value+'</strong>'),label+' '+value);
  }
  report={...report,status:'pending'};
  assert.doesNotMatch(render(),/<section[^>]*data-testid="worker-approved-mai-kpi"/);
  // DO MACHINE: same approved correction/restore oracle as the HTTP and XLSX suites.
  for(const [ok,ng] of [[90,10],[91,9],[93,7],[91,9]]){
    report={...original,process_code:'DO',operation_mode:'MACHINE',total_time:2.25,actual_time:2,deduction_time:.25,standard_output:100,tt_ok:ok,tt_ng:ng,actual_output:100,machine_lines:[{machine_time_hours:2.25,deduction_time_hours:.25,standard_output:100}]};
    const html=render();
    assert.match(html,/<section[^>]*data-testid="worker-approved-do-kpi"/);
    for(const [label,value] of [['TT định mức','100'],['Tổng sản lượng','100'],['Sản lượng OK',String(ok)],['Sản lượng NG',String(ng)],['% năng suất','100%'],['Học việc','50%']])
      assert.ok(html.includes(label+'</span><strong>'+value+'</strong>'),label+' '+value);
  }
  const doReport=report;
  for(const patch of [{status:'pending'},{operation_mode:'MANUAL'},{process_code:'EP'}]){
    report={...doReport,...patch};
    assert.doesNotMatch(render(),/<section[^>]*data-testid="worker-approved-do-kpi"/);
  }
  // Owner TT Kiểm: W=4 already resolved, E differs from V-W.
  for(const code of ['K1','K2']){
    report={...original,process_code:code,operation_mode:'MANUAL',total_time:5,actual_time:4,deduction_time:2,standard_output:100,training_percent_snapshot:50,training_percent:100,tt_ok:185,tt_ng:15,actual_output:200};
    const html=render();
    assert.ok(html.includes('data-testid="worker-approved-'+code.toLowerCase()+'-kpi"'));
    for(const [label,value] of [['TT định mức','200'],['Tổng sản lượng','200'],['Sản lượng OK','185'],['Sản lượng NG','15'],['% năng suất','100%'],['Học việc','50%']])assert.ok(html.includes(label+'</span><strong>'+value+'</strong>'),code+' '+label);
  }
  for(const identity of [{process_code:'XLBV',process_id:6},{process_code:'',process_id:60004}]){
    for(const [quantity,expected] of [[93,'93'],[0,'0'],[null,'—'],[1.5,'—']]){
      report={...original,...identity,actual_output:quantity,tt_ok:quantity,tt_ng:0,actual_time:2};
      const html=render();
      assert.match(html,/data-testid="xlbv-saved-kpi"/);
      for(const [label,value] of [['Tổng sản lượng',expected],['Sản lượng OK',expected],['Sản lượng NG','0'],['Giờ thực tế','2'],['TT định mức','—'],['% năng suất','—'],['Phân loại','—'],['Giờ kế hoạch (L)','—'],['Học việc (%)','—'],['Điểm tháng','Xem tổng hợp theo tháng']])assert.ok(html.includes(label+'</span><strong>'+value+'</strong>'),label+' '+value);
    }
  }
  assert.match(read('routes/AppRouter.tsx'),/path="history\/:id"[^\n]*<ProductionDetail\/>/);
  assert.match(read('pages/worker/WorkerReportEditV2.tsx'),/readOnly && reportSupplement\?\.\(report\)/);
});


test('delayed submission return cannot evict a newer report edit or a remounted form',()=>{
 const {scheduleProcessSubmitReturn}=require(path.join(src,'pages/worker/processSubmitNavigation.ts'));
 let generation=1,location='/worker/process/mai',navigations=0;
 const origin=location,owner=generation;
 const current=()=>generation===owner&&location===origin;
 const timers=[];
 const schedule=(fn,ms)=>{assert.equal(ms,900);timers.push(fn);};
 const navigate=()=>{navigations++;};
 scheduleProcessSubmitReturn(current,navigate,schedule);
 assert.equal(timers.length,1);
 location='/worker/history/303/edit';
 timers.shift()();
 assert.equal(navigations,0,'stale create timer must not redirect the edit');
 scheduleProcessSubmitReturn(current,navigate,schedule);
 assert.equal(timers.length,0,'late API completion must not schedule a stale redirect');
 location=origin;generation++;
 scheduleProcessSubmitReturn(current,navigate,schedule);
 assert.equal(timers.length,0,'reentering the same URL does not revive the previous submit');
 const nextOwner=generation;
 scheduleProcessSubmitReturn(()=>generation===nextOwner&&location===origin,navigate,schedule);
 timers.shift()();assert.equal(navigations,1,'current form retains its normal success return');
 const page=read('pages/worker/ProcessPage.tsx'),workflow=read('pages/worker/processSubmitWorkflow.ts');
 assert.match(page,/useLayoutEffect\(\(\) => \{\s*submitRouteGenerationRef.current \+= 1;\s*return \(\) => \{ submitRouteGenerationRef.current \+= 1; \};\s*\}, \[submitRouteKey\]\)/);
 assert.match(page,/isSubmitRouteCurrent: \(\) => submitRouteGenerationRef.current === generation && window.location.href === origin/);
 assert.match(workflow,/scheduleProcessSubmitReturn\(isSubmitRouteCurrent, \(\) => navigate\("\/worker", \{ replace: true \}\)/);
});


test('validation focus is synchronous, row-specific and never interrupts a subsequent quantity correction',()=>{
 const {focusProcessValidationTarget}=require(path.join(src,'pages/worker/processValidationFocus.ts'));
 const originalDocument=global.document,originalWindow=global.window;
 let active=null,scheduled=0;
 const field=(name)=>({name,isConnected:true,focus(){active=this;},scrollIntoView(){}});
 const card=(code)=>{
  const ok=field(code+'-ok'),ng=field(code+'-ng'),machine=field(code+'-machine'),hours=field(code+'-hours');
  return {ok,ng,machine,hours,invalid:null,querySelector(selector){
   if(selector==='.machine-card-title-wrap div > span')return {textContent:code};
   if(selector.includes(':invalid'))return this.invalid;
   if(selector==='.machine-quantity-ok input')return ok;
   if(selector==='.machine-quantity-ng input')return ng;
   if(selector.includes('machineNo'))return machine;
   if(selector.includes('data-machine-time-part'))return hours;
   return null;
  }};
 };
 const first=card('CAN01'),second=card('MAI02');
 const doc={querySelectorAll:()=>[first,second],querySelector:()=>first.machine};
 global.document=doc;global.window={setTimeout(){scheduled++;}};
 try{
  let ngShown=false;
  const showNg=value=>{ngShown=value;};
  focusProcessValidationTarget('Máy CAN01: OK và NG phải là kg không âm tối đa hai chữ số thập phân',true,showNg,()=>{});
  assert.equal(active,first.ok);assert.equal(ngShown,true);
  first.ng.focus();assert.equal(active,first.ng);assert.equal(scheduled,0,'no delayed focus may steal the next edit');
  first.invalid=first.ng;
  focusProcessValidationTarget('Máy CAN01: OK và NG phải là kg không âm tối đa hai chữ số thập phân',true,showNg,()=>{});
  assert.equal(active,first.ng);
  focusProcessValidationTarget('Máy CAN01: tổng chi tiết lỗi (0) phải bằng NG (0.15)',true,showNg,()=>{});
  assert.equal(active,first.ng);
  focusProcessValidationTarget('Máy MAI02: OK và NG phải là số nguyên không âm',true,showNg,()=>{});
  assert.equal(active,second.ok);
  focusProcessValidationTarget('Máy 2: thời gian thực tế phải lớn hơn 0',true,showNg,()=>{});
  assert.equal(active,second.hours);
  focusProcessValidationTarget('Máy 2 không hợp lệ',true,showNg,()=>{});
  assert.equal(active,first.machine);
  assert.equal(scheduled,0);
 }finally{global.document=originalDocument;global.window=originalWindow;}
});
