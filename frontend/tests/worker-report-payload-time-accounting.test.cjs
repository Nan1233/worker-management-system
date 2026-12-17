'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');

const root = path.join(__dirname, '..');
const submissionPath = path.join(root, 'src/pages/worker/processReportSubmission.ts');

function loadSubmissionModule() {
  const source = fs.readFileSync(submissionPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const compiledModule = new Module(submissionPath, module);
  compiledModule.filename = submissionPath;
  compiledModule.paths = Module._nodeModulePaths(path.dirname(submissionPath));
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent?.filename === submissionPath && ['./xlbvFormContract', './gcWorkerHours'].includes(request)) {
      // Exercise the real XLBV and GC hours contracts, not stubs. The test loader transpiles
      // TypeScript explicitly because Node's CommonJS resolver cannot find .ts
      // dependencies through an extensionless require.
      const contractPath = path.join(path.dirname(submissionPath), request + '.ts');
      const contract = new Module(contractPath, compiledModule);
      contract.filename = contractPath;
      contract.paths = Module._nodeModulePaths(path.dirname(contractPath));
      contract._compile(ts.transpileModule(fs.readFileSync(contractPath, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
      }).outputText, contractPath);
      return contract.exports;
    }
    if (parent?.filename === submissionPath && request === './productSuggestionRules') {
      return {
        getFullProductCode: (alias) => alias,
        isNoStandardLongWork: () => false,
        isGcAutomaticMachine: (() => {
          const rulesPath = path.join(path.dirname(submissionPath), 'productSuggestionRules.ts');
          const rules = { exports: {} };
          const compiledRules = ts.transpileModule(fs.readFileSync(rulesPath, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
          }).outputText;
          new Function('exports', 'require', 'module', compiledRules)(
            rules.exports,
            (request) => {
              if (request === '../../services/gcMachineWorkType') return { gcWorkTypeOfMachine: () => null };
              throw new Error('Unexpected product rules dependency: ' + request);
            },
            rules
          );
          return rules.exports.isGcAutomaticMachine;
        })()
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    compiledModule._compile(compiled, submissionPath);
  } finally {
    Module._load = originalLoad;
  }
  return compiledModule.exports;
}

function makeArgs(processCode) {
  return {
    clientRequestId: 'test-request-001',
    processId: processCode === 'GC' ? 1 : 2,
    processCode,
    form: {
      workDate: '2026-10-14',
      shift: 'A',
      workerCode: 'W001',
      workerName: 'Test Worker',
      trainingPercent: '100',
      machineNo: 'M1',
      totalTime: '9',
      actualTime: '8',
      actualHours: '8',
      actualMinutes: '0',
      deductionTime: '1',
      productName: 'P1',
      standardOutput: '100',
      actualOutput: '12',
      ttOk: '10',
      ttNg: '2',
      kqdDapLai: '',
      kqdTuot: '',
      voDoLong: '',
      xuocDoLong: '',
      congGay: '',
      xoay: '',
      khongDut: '',
      baviaHut: '',
      ppcm: '',
      loiCaoSu: '',
      ngKichThuoc: '',
      catLem: '',
      note: '',
      executionMethod: 'MACHINE',
      adjustmentCount: '0',
      workType: '',
      k1DeductionWork: '',
    },
    extraData: {},
    operationType: 'CUT',
    isCutLongProcess: processCode === 'GC',
    isCvkMode: false,
    usesAnyMachine: true,
    usesMultiMachineLines: true,
    usesSingleMachine: false,
    machineLines: [{
      machineCode: 'M1',
      productCode: 'P1',
      hours: '8',
      minutes: '0',
      adjustmentMinutes: '0',
      adjustmentCount: '0',
      deductions: { matDien: '60' },
      selectedDeductions: ['matDien'],
      okQuantity: '10',
      ngQuantity: '2',
      standardOutputPerHour: 100,
      standardTimeSeconds: null,
      standardSource: 'DEFAULT',
      standardLoading: false,
      standardError: '',
      selectedDefects: [],
      defects: {},
    }],
    machineOptions: [],
    productOptions: [],
    activeNgOptions: [],
    deductions: { matDien: '60' },
    activeDeductionOptions: [{ key: 'matDien', id: 1, code: 'MAT_DIEN', label: 'Mất điện' }],
  };
}

async function makePayload(processCode) {
  const { buildProductionReportPayload } = loadSubmissionModule();
  return buildProductionReportPayload(makeArgs(processCode));
}

test('non-GC machine-line payload preserves worker actual/gross/deduction time for daily-hours accounting', async () => {
  const payload = await makePayload('MAI');
  assert.equal(payload.actual_time, 8, 'worker actual time must remain on the parent report');
  assert.equal(payload.deduction_time, 1, 'deduction time must remain on the parent report');
  assert.equal(payload.total_time, 9, 'gross report time must remain actual plus deduction');
  assert.equal(payload.actual_output, 0, 'machine-line output must not be double-counted on the parent');
  assert.equal(payload.tt_ok, 0, 'machine-line OK must not be double-counted on the parent');
  assert.equal(payload.tt_ng, 0, 'machine-line NG must not be double-counted on the parent');
  assert.equal(payload.machine_lines[0].actual_time_hours, 8);
  assert.equal(payload.machine_lines[0].machine_time_hours, 9);
});

test('GC machine-line payload preserves its established per-machine-only time contract', async () => {
  const { buildProductionReportPayload } = loadSubmissionModule();
  const args = makeArgs('GC');
  Object.assign(args.form, { gcWorkerTotalHours: '7.5', gcWorkerDeductionHours: '0.5' });
  const payload = buildProductionReportPayload(args);
  assert.equal(payload.worker_total_hours, 7.5);
  assert.equal(payload.worker_deduction_hours, 0.5);
  assert.equal(payload.machine_lines[0].deduction_time_hours, 1);
  assert.equal(payload.actual_time, 0);
  assert.equal(payload.deduction_time, 0);
  assert.equal(payload.total_time, 0);
  assert.equal(payload.machine_lines[0].actual_time_hours, 8);
  assert.equal(payload.machine_lines[0].machine_time_hours, 9);
});


test('MAI mixed machine and manual products become two independent reports', () => {
  const { buildProductionReportPayloads } = loadSubmissionModule();
  const args = makeArgs('MAI');
  args.clientRequestId = 'mixed-mai-request';
  args.machineLines.push({
    ...args.machineLines[0],
    machineCode: '',
    productCode: 'P2',
    hours: '4',
    minutes: '30',
    okQuantity: '20',
    ngQuantity: '1',
    standardOutputPerHour: 120,
    deductions: {},
    selectedDeductions: [],
    defects: {},
    selectedDefects: [],
  });

  const [machineReport, manualReport] = buildProductionReportPayloads(args);
  assert.equal(machineReport.operation_mode, 'MACHINE');
  assert.equal(machineReport.machine_no, 'M1');
  assert.equal(machineReport.machine_lines.length, 1);
  assert.equal(machineReport.machine_lines[0].product_code, 'P1');

  assert.equal(manualReport.operation_mode, 'MANUAL');
  assert.equal(manualReport.machine_no, null);
  assert.deepEqual(manualReport.machine_lines, []);
  assert.equal(manualReport.product_name, 'P2');
  assert.equal(manualReport.tt_ok, 20);
  assert.equal(manualReport.tt_ng, 1);
  assert.equal(manualReport.actual_time, 4.5);
  assert.equal(manualReport.standard_output, 120);
  assert.notEqual(machineReport.client_request_id, manualReport.client_request_id);
});

test('explicit K2 payload keeps F numeric, V independent of E and all defect details', () => {
 const {buildProductionReportPayload}=loadSubmissionModule();
 const args=makeArgs('K2');
 Object.assign(args,{processId:5,processCode:'K2',usesAnyMachine:false,usesMultiMachineLines:false,usesSingleMachine:false,machineLines:[]});
 Object.assign(args.form,{k2ShortageHours:'1',actualTime:'4',totalTime:'6',deductionTime:'2',ttOk:'185',ttNg:'15',actualOutput:'200',d1:'8',d2:'4',d3:'15'});
 args.activeNgOptions=[{key:'d1',id:1,label:'Tái đi CVN'},{key:'d2',id:2,label:'KQD'},{key:'d3',id:3,label:'Normal'}];
 const p=buildProductionReportPayload(args);
 assert.deepEqual([p.total_time,p.actual_time,p.deduction_time,p.tt_ng,p.actual_output,p.extra_data.k2_shortage_hours],[5,4,2,15,200,1]);
 assert.equal(p.defects.reduce((sum,d)=>sum+d.quantity,0),27);
 args.form.k2ShortageHours='';
 const legacy=buildProductionReportPayload(args);
 assert.equal(legacy.total_time,6);
 assert.equal(Object.hasOwn(legacy.extra_data,'k2_shortage_hours'),false);
});

test('K2 explicit selected machine keeps line OK and counted NG despite stale parent; zero F is explicit', () => {
 const {buildProductionReportPayload}=loadSubmissionModule();
 const a=makeArgs('K2');
 Object.assign(a,{processId:5,usesAnyMachine:true,usesSingleMachine:true,usesMultiMachineLines:false});
 Object.assign(a.form,{machineNo:'M1',productName:'P1',k2ShortageHours:'1',ttOk:'9',ttNg:'2'});
 a.activeNgOptions=[{key:'d1',id:1,label:'Tái đi CVN'},{key:'d2',id:2,label:'KQD'},{key:'d3',id:3,label:'Normal'}];
 a.activeDeductionOptions=[{key:'e',id:1,label:'E'}];
 a.machineLines=[{machineCode:'M1',productCode:'P1',hours:'4',minutes:'0',okQuantity:'185',ngQuantity:'15',defects:{d1:'8',d2:'4',d3:'15'},selectedDefects:['d1','d2','d3'],deductions:{e:'120'},standardOutputPerHour:100}];
 const p=buildProductionReportPayload(a), l=p.machine_lines[0];
 assert.deepEqual([p.total_time,p.actual_time,p.deduction_time,l.ok_quantity,l.ng_quantity,p.extra_data.k2_shortage_hours],[5,4,2,185,15,1]);
 assert.equal(l.defects.reduce((s,d)=>s+d.quantity,0),27);
 a.form.k2ShortageHours='0';
 const zero=buildProductionReportPayload(a);
 assert.equal(zero.total_time,4);assert.equal(zero.extra_data.k2_shortage_hours,0);
});


test('CAN duration-only payload never reconstructs overnight participation from hidden clock values',()=>{
 const {buildProductionReportPayload}=loadSubmissionModule();
 const a=makeArgs('CAN');a.processId=8;
 Object.assign(a.machineLines[0],{participationStart:'20:00',participationEnd:'05:00'});
 const p=buildProductionReportPayload(a),l=p.machine_lines[0];
 assert.equal(Object.hasOwn(l,'participation_start_at'),false);assert.equal(Object.hasOwn(l,'participation_end_at'),false);
 assert.equal(l.actual_time_hours,8);assert.equal(l.machine_time_hours,9);
 Object.assign(a.machineLines[0],{participationStart:'',participationEnd:''});
 const old=buildProductionReportPayload(a).machine_lines[0];assert.equal(Object.hasOwn(old,'participation_start_at'),false);assert.equal(Object.hasOwn(old,'participation_end_at'),false);
});


test('CAN edit hydration preserves wall clock but duration-only payload leaves stored interval untouched',()=>{
 const {restoreCanParticipationTime,buildCanParticipationPayload,buildProductionReportPayload}=loadSubmissionModule();
 const a=makeArgs('CAN');a.processId=8;
 const start=restoreCanParticipationTime('2026-10-14 20:00:00.000');
 const end=restoreCanParticipationTime('2026-10-15T05:00:00.000Z');
 Object.assign(a.machineLines[0],{participationStart:start,participationEnd:end});
 const line=buildProductionReportPayload(a).machine_lines[0];
 assert.equal(start,'20:00');assert.equal(end,'05:00');
 assert.deepEqual(buildCanParticipationPayload(a.form.workDate,start,end),{participation_start_at:'2026-10-14 20:00:00',participation_end_at:'2026-10-15 05:00:00'});
 assert.equal(Object.hasOwn(line,'participation_start_at'),false);assert.equal(Object.hasOwn(line,'participation_end_at'),false);
 for(const value of [null,undefined,'','invalid'])assert.equal(restoreCanParticipationTime(value),'');
 for(const args of [['2026-02-30','08:00','09:00'],['2026-10-14','25:00','09:00'],['2026-10-14','08:00','08:00'],['2026-10-14','08:00','21:00']])assert.deepEqual(buildCanParticipationPayload(...args),{participation_start_at:null,participation_end_at:null});
});

test('CAN duration-only payload ignores stale clock values; explicit interval helper rejects malformed intervals',()=>{
 const {buildProductionReportPayload,buildCanParticipationPayload}=loadSubmissionModule();
 const a=makeArgs('CAN');a.processId=8;
 for(const [start,end] of [['08:00',''],['','09:00'],['08:00','08:00'],['25:00','09:00'],['08:00','21:00']]){
  Object.assign(a.machineLines[0],{participationStart:start,participationEnd:end});
  assert.deepEqual(buildCanParticipationPayload(a.form.workDate,start,end),{participation_start_at:null,participation_end_at:null});
  const l=buildProductionReportPayload(a).machine_lines[0];
  assert.equal(Object.hasOwn(l,'participation_start_at'),false);assert.equal(Object.hasOwn(l,'participation_end_at'),false);
 }
});


test('EP canonical and legacy payloads preserve selected machine detail and reject invalid hidden quantities',()=>{
 const {buildProductionReportPayload}=loadSubmissionModule();
 for(const id of [7,60003]){
  const a=makeArgs('EP');a.processId=id;
  a.usesMultiMachineLines=false;a.usesSingleMachine=true;
  a.activeNgOptions=[{key:'d',id:1,code:'EP01',label:'EP01'}];
  Object.assign(a.machineLines[0],{okQuantity:'10',ngQuantity:'2',actualQuantity:'12',selectedDefects:['d'],defects:{d:'2'}});
  const p=buildProductionReportPayload(a),l=p.machine_lines[0];
  assert.deepEqual([l.actual_time_hours,l.machine_time_hours,l.deduction_time_hours,l.ok_quantity,l.ng_quantity,l.defects[0].quantity],[8,9,1,10,2,2]);
  for(const invalid of ['-1','abc','1.5']){
   a.machineLines[0].defects.hidden=invalid;
   assert.throws(()=>buildProductionReportPayload(a),/sản lượng nguyên/);
  }
  delete a.machineLines[0].defects.hidden;
  a.machineLines[0].actualQuantity='13';assert.throws(()=>buildProductionReportPayload(a),/KQSX/);
  a.machineLines[0].actualQuantity='12';a.machineLines=[];a.form.machineNo='';
  assert.throws(()=>buildProductionReportPayload(a),/đúng một máy/);
 }
});


test('CAN owner-approved selected date, exact 12h and month/year rollover',()=>{
 const {buildCanParticipationPayload}=loadSubmissionModule();
 assert.deepEqual(buildCanParticipationPayload('2026-12-31','23:00','11:00'),{participation_start_at:'2026-12-31 23:00:00',participation_end_at:'2027-01-01 11:00:00'});
 assert.deepEqual(buildCanParticipationPayload('2026-12-31','23:00','11:01'),{participation_start_at:null,participation_end_at:null});
});


test('EP duration-only payload preserves integer output and explicit interval helper uses selected date',()=>{
 const {buildProductionReportPayload,buildCanParticipationPayload}=loadSubmissionModule();
 const a=makeArgs('EP');a.processId=7;
 Object.assign(a.machineLines[0],{participationStart:'20:00',participationEnd:'05:00',okQuantity:'100',ngQuantity:'0',defects:{},selectedDefects:[]});
 const p=buildProductionReportPayload(a),l=p.machine_lines[0];
 assert.equal(Object.hasOwn(l,'participation_start_at'),false);
 assert.equal(Object.hasOwn(l,'participation_end_at'),false);
 assert.deepEqual(buildCanParticipationPayload(a.form.workDate,'20:00','05:00'),{participation_start_at:'2026-10-14 20:00:00',participation_end_at:'2026-10-15 05:00:00'});
 assert.equal(l.ok_quantity,100);assert.equal(l.ng_quantity,0);
 Object.assign(a.machineLines[0],{participationEnd:'09:00'});
 assert.deepEqual(buildCanParticipationPayload(a.form.workDate,'20:00','09:00'),{participation_start_at:null,participation_end_at:null});
 const invalid=buildProductionReportPayload(a).machine_lines[0];
 assert.equal(Object.hasOwn(invalid,'participation_start_at'),false);assert.equal(Object.hasOwn(invalid,'participation_end_at'),false);
});

 test('GC new machine report rejects missing or invalid independent attendance', () => {
  const { buildProductionReportPayload } = loadSubmissionModule();
  for (const [total, deduction] of [['','0'], ['8',''], ['8','9'], ['13','0'], ['8','-1']]) {
    const args = makeArgs('GC');
    Object.assign(args.form, { gcWorkerTotalHours: total, gcWorkerDeductionHours: deduction });
    assert.throws(() => buildProductionReportPayload(args), /tổng giờ công và khấu trừ công nhân/);
  }
});
