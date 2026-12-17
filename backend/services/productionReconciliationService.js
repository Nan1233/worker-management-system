'use strict';

// Pure, read-only reconciliation contract. Callers supply canonical snapshots;
// this module never connects to a database or mutates source records.
const {calculateGiaCongMachineNetHours}=require('./giaCongMachineAccounting');
const DIMENSIONS = Object.freeze(['work_date','shift','process_id','worker_id','machine_code','product_code']);

function scalar(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0,10);
  return String(value).trim();
}
function keyOf(row, fields) {
  return JSON.stringify(fields.map(field => scalar(row?.[field])));
}
function identityOf(row, fields) { return Object.fromEntries(fields.map((field) => [field, scalar(row?.[field])])); }
function numberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) throw Object.assign(new Error('RECONCILIATION_NUMBER_INVALID'), {code:'RECONCILIATION_NUMBER_INVALID'});
  return n;
}
function index(rows, fields, label, findings) {
  const map = new Map();
  for (const row of rows || []) {
    const key = keyOf(row, fields);
    const group = map.get(key) || [];
    group.push(row);
    map.set(key, group);
  }
  for (const [key, group] of map) {
    if (group.length > 1) findings.push({type:'DUPLICATE',dataset:label.replace(/_(EXPECTED|ACTUAL)$/,''),key,identity:identityOf(group[0],fields),expected:1,actual:group.length});
  }
  return map;
}
function compareMetric(findings, dataset, key, field, expectedValue, actualValue, identity=null) {
  const expected = numberOrNull(expectedValue), actual = numberOrNull(actualValue);
  if (expected === null || actual === null) {
    if (expected !== actual) findings.push({type:'NULL_MISMATCH',dataset,key,identity,field,expected,actual});
    return;
  }
  if (Math.abs(expected-actual)>1e-9) findings.push({type:'VALUE_MISMATCH',dataset,key,identity,field,expected,actual});
}
function compareRows(findings, dataset, expectedRows, actualRows, fields, metrics=[]) {
  const expected=index(expectedRows,fields,dataset+'_EXPECTED',findings);
  const actual=index(actualRows,fields,dataset+'_ACTUAL',findings);
  for(const [key,rows] of expected) if(!actual.has(key)) findings.push({type:'MISSING',dataset,key,identity:identityOf(rows[0],fields),expected:rows.length,actual:0});
  for(const [key,rows] of actual) if(!expected.has(key)) findings.push({type:'UNEXPECTED',dataset,key,identity:identityOf(rows[0],fields),expected:0,actual:rows.length});
  for(const [key,left] of expected){
    const right=actual.get(key);
    if(!right||left.length!==1||right.length!==1) continue;
    for(const field of metrics) compareMetric(findings,dataset,key,field,left[0][field],right[0][field],identityOf(left[0],fields));
  }
}
function aggregate(rows, fields, metric) {
  const result=new Map();
  for(const row of rows||[]){
    const key=keyOf(row,fields), value=numberOrNull(row?.[metric]);
    const prior=result.get(key);
    if(!prior) result.set(key,{value, count:1, identity:identityOf(row,fields)});
    else {
      prior.count++;
      if(prior.value===null||value===null) prior.value=null;
      else prior.value+=value;
    }
  }
  return result;
}
function compareAggregate(findings,dataset,expectedRows,actualRows,fields,metric){
  const left=aggregate(expectedRows,fields,metric),right=aggregate(actualRows,fields,metric);
  for(const [key,v] of left) {
    const observed=right.get(key);
    if(!observed) findings.push({type:'MISSING',dataset,key,identity:v.identity,expected:v.count,actual:0});
    else compareMetric(findings,dataset,key,metric,v.value,observed.value,v.identity);
  }
  for(const [key,v] of right) if(!left.has(key)) {
    findings.push({type:'UNEXPECTED',dataset,key,identity:v.identity,expected:null,actual:v.value});
  }
}

const PRODUCTION_SOURCE_DATASETS=Object.freeze(["reports","approvedReports","machineLines","approvedMachineLines","defects","persistedDefects","deductions","persistedDeductions","machineEvents","linkedMachineEvents","accountingSnapshots","monthlyAccountingSnapshots","monthlySummary","expectedReportDetails","expectedMachineLineDetails","expectedLegacyMachineDeductions","expectedPhysicalEventDefects"]);
const PRODUCTION_EXCEL_DATASETS=Object.freeze(["excelRows","excelExpectedRows","excelPhysicalMachineRows","excelExpectedVisibleDetails","excelVisibleDetails","excelReportDetails","excelMachineLineDetails","excelLegacyMachineDeductions","excelPhysicalEventDefects"]);
function requireProductionDatasets(snapshot,keys=PRODUCTION_SOURCE_DATASETS){
  for(const dataset of keys) if(!Array.isArray(snapshot[dataset])){
    const code='RECONCILIATION_PRODUCTION_SNAPSHOT_REQUIRED';
    throw Object.assign(new Error(code+': '+dataset),{code,dataset});
  }
}
function reconcileProductionSnapshot(snapshot={}) {
  if(snapshot.mode==='production')requireProductionDatasets(snapshot,[...PRODUCTION_SOURCE_DATASETS,...PRODUCTION_EXCEL_DATASETS]);
  const findings=[];
  compareRows(findings,'reports',snapshot.reports||[],snapshot.approvedReports||[],['report_id'],[
    'actual_output','tt_ok','tt_ng','worker_hours','worker_deduction_hours'
  ]);
  compareRows(findings,'machine_lines',snapshot.machineLines||[],snapshot.approvedMachineLines||[],['report_id','machine_line_id','machine_code','product_code'],[
    'machine_time_hours','counted_output','maximum_output'
  ]);
  compareRows(findings,'defects',snapshot.defects||[],snapshot.persistedDefects||[],['report_id','defect_type_id'],['quantity']);
  compareRows(findings,'deductions',snapshot.deductions||[],snapshot.persistedDeductions||[],['report_id','deduction_type_id'],['hours']);
  compareRows(findings,'machine_events',snapshot.machineEvents||[],snapshot.linkedMachineEvents||[],['event_id'],[
    'machine_time_hours','physical_deduction_hours','physical_ok_quantity','physical_ng_quantity','physical_total_output'
  ]);
  compareRows(findings,'accounting_snapshots',snapshot.accountingSnapshots||[],snapshot.monthlyAccountingSnapshots||[],['snapshot_id'],[
    'machine_hours','worker_hours','machine_deduction_hours','worker_deduction_hours','actual_output','planned_output','score'
  ]);
  compareAggregate(findings,'monthly_summary',snapshot.accountingSnapshots||[],snapshot.monthlySummary||[],DIMENSIONS,'actual_output');
  // Excel identity is independent of production grouping. Legacy aggregate-only
  // inputs have no row identity and cannot establish identity uniqueness.
  index((snapshot.excelRows||[]).filter(row=>scalar(row.report_id)!==null),
    ['report_id','machine_line_id','event_id','worker_id'],'excel_output_ACTUAL',findings);
  compareAggregate(findings,'excel_output',snapshot.monthlySummary||[],snapshot.excelRows||[],DIMENSIONS,'actual_output');
  if (Array.isArray(snapshot.excelExpectedRows)) {
    compareRows(findings,'excel_worker_metrics',snapshot.excelExpectedRows,snapshot.excelRows||[],['sheet','report_id','machine_line_id','event_id','worker_code',...DIMENSIONS],[
      'actual_output',
      'tt_ok','tt_ng','worker_hours','worker_deduction_hours'
    ]);
  }
  if(Array.isArray(snapshot.excelPhysicalMachineRows)){
    const expected=(snapshot.machineEvents||[]).map(event=>({
      machine_event_id:event.event_id,
      machine_hours:numberOrNull(event.machine_time_hours),
      machine_deduction_hours:numberOrNull(event.physical_deduction_hours),
      machine_net_hours:calculateGiaCongMachineNetHours(numberOrNull(event.machine_time_hours),numberOrNull(event.physical_deduction_hours))
    }));
    const actual=snapshot.excelPhysicalMachineRows;
    compareRows(findings,'excel_physical_machine_metrics',expected,actual,['machine_event_id'],
      ['machine_hours','machine_deduction_hours','machine_net_hours']);
    const linked=new Set((snapshot.excelRows||[]).filter(row=>row.event_id!=null&&row.machine_line_id!=null&&Number(row.process_id)===1).map(row=>scalar(row.event_id)));
    const physical=new Set(actual.map(row=>scalar(row.machine_event_id)));
    for(const id of linked) if(!physical.has(id)) findings.push({type:'MISSING',dataset:'excel_physical_machine_links',identity:{machine_event_id:id},key:JSON.stringify([id]),expected:1,actual:0});
    for(const id of physical) if(!linked.has(id)) findings.push({type:'UNEXPECTED',dataset:'excel_physical_machine_links',identity:{machine_event_id:id},key:JSON.stringify([id]),expected:0,actual:1});
    for(const row of snapshot.excelRows||[]) if(row.event_id!=null&&(row.machine_line_id==null||Number(row.process_id)!==1))
      findings.push({type:'VALUE_MISMATCH',dataset:'excel_physical_machine_links',identity:{report_id:scalar(row.report_id),machine_event_id:scalar(row.event_id)},field:'event_link',expected:1,actual:0});
  }
  if(Object.hasOwn(snapshot,'excelVisibleDetails')||Object.hasOwn(snapshot,'excelExpectedVisibleDetails')){
    if(!Array.isArray(snapshot.excelVisibleDetails)||!Array.isArray(snapshot.excelExpectedVisibleDetails)){
      const code='RECONCILIATION_VISIBLE_DETAIL_SNAPSHOT_REQUIRED';throw Object.assign(new Error(code),{code});
    }
    // Column identity is positional, never inferred from fuzzy header names.
    const keys=['sheet','report_id','machine_line_id','event_id','column'];
    compareRows(findings,'excel_visible_details',snapshot.excelExpectedVisibleDetails,snapshot.excelVisibleDetails,keys,['value']);
    const actual=index(snapshot.excelVisibleDetails,keys,'excel_visible_headers_ACTUAL',[]);
    for(const row of snapshot.excelExpectedVisibleDetails){
      const key=keyOf(row,keys),observed=actual.get(key);
      if(observed?.length===1&&row.header!==observed[0].header)
        findings.push({type:'VALUE_MISMATCH',dataset:'excel_visible_headers',key,identity:identityOf(row,keys),field:'header',expected:row.header,actual:observed[0].header});
    }
  }
  const detailContracts=[
    ['excel_report_details','expectedReportDetails','excelReportDetails',['report_id','detail_kind','detail_type_id'],['value']],
    ['excel_machine_line_details','expectedMachineLineDetails','excelMachineLineDetails',['report_id','machine_line_id','machine_event_id','detail_kind','detail_type_id'],['value']],
    ['excel_legacy_machine_deductions','expectedLegacyMachineDeductions','excelLegacyMachineDeductions',['report_id','deduction_type_id'],['hours']]
  ];
  if(detailContracts.some(([,expected,actual])=>Object.hasOwn(snapshot,expected)||Object.hasOwn(snapshot,actual))){
    for(const [dataset,expected,actual,keys,metrics] of detailContracts){
      if(!Array.isArray(snapshot[expected])||!Array.isArray(snapshot[actual])){
        const code='RECONCILIATION_DETAIL_SNAPSHOT_REQUIRED';
        throw Object.assign(new Error(code+': '+dataset),{code,dataset});
      }
      compareRows(findings,dataset,snapshot[expected],snapshot[actual],keys,metrics);
    }
  }
  if(Object.hasOwn(snapshot,'expectedPhysicalEventDefects')||Object.hasOwn(snapshot,'excelPhysicalEventDefects')){
    const expected=snapshot.expectedPhysicalEventDefects,actual=snapshot.excelPhysicalEventDefects;
    const dataset='excel_physical_event_defects';
    if(!Array.isArray(expected)||!Array.isArray(actual)){
      const code='RECONCILIATION_EVENT_DEFECT_SNAPSHOT_REQUIRED';
      throw Object.assign(new Error(code),{code,dataset});
    }
    compareRows(findings,dataset,expected,actual,['machine_event_id','defect_type_id','responsible_worker_id'],['quantity']);
    // Sum raw physical rows once per event, never through participant rows.
    // An unknown quantity makes the event total unknown; no rows means zero.
    const totals=aggregate(actual,['machine_event_id'],'quantity');
    const events=index(snapshot.machineEvents||[],['event_id'],'excel_physical_event_ng_EXPECTED',[]);
    if(snapshot.mode==='production'){
      for(const row of [...expected,...actual]){
        const validId=v=>v!==null&&v!==undefined&&v!==''&&Number.isSafeInteger(Number(v))&&Number(v)>0;
        if(!validId(row.machine_event_id)||!validId(row.defect_type_id)||!validId(row.responsible_worker_id)||
          row.quantity===null||row.quantity===undefined||row.quantity===''||!Number.isSafeInteger(Number(row.quantity))||Number(row.quantity)<0)
          findings.push({type:'VALUE_MISMATCH',dataset,key:keyOf(row,['machine_event_id','defect_type_id','responsible_worker_id']),identity:identityOf(row,['machine_event_id','defect_type_id','responsible_worker_id']),field:'production_schema',expected:1,actual:0});
      }
      const linked=new Set(snapshot.machineLines.filter(row=>row.machine_event_id!=null).map(row=>scalar(row.machine_event_id)));
      for(const id of linked)if(!events.has(JSON.stringify([id])))findings.push({type:'MISSING',dataset:'excel_physical_event_ng',key:JSON.stringify([id]),identity:{machine_event_id:id},expected:1,actual:0});
      for(const [key,group] of events)if(!linked.has(scalar(group[0].event_id)))findings.push({type:'UNEXPECTED',dataset:'excel_physical_event_ng',key,identity:{machine_event_id:scalar(group[0].event_id)},expected:0,actual:1});
      for(const [key,total] of totals)if(!events.has(key))findings.push({type:'UNEXPECTED',dataset:'excel_physical_event_ng',key,identity:total.identity,expected:null,actual:total.value});
      for(const row of expected)if(!events.has(keyOf(row,['machine_event_id'])))findings.push({type:'UNEXPECTED',dataset:'expected_physical_event_defects',key:keyOf(row,['machine_event_id']),identity:identityOf(row,['machine_event_id']),expected:0,actual:1});
    }
    for(const [key,group] of events){
      if(group.length!==1)continue;
      const event=group[0],identity={machine_event_id:scalar(event.event_id)};
      if(snapshot.mode==='production'&&(!Object.hasOwn(event,'physical_ng_quantity')||event.physical_ng_quantity===undefined)){
        findings.push({type:'MISSING',dataset:'excel_physical_event_ng',key,identity,field:'physical_ng_quantity',expected:1,actual:0});continue;
      }
      if(snapshot.mode==='production'&&(event.physical_ng_quantity===null||event.physical_ng_quantity===''||!Number.isSafeInteger(Number(event.physical_ng_quantity))||Number(event.physical_ng_quantity)<0)){
        findings.push({type:'VALUE_MISMATCH',dataset:'excel_physical_event_ng',key,identity,field:'physical_ng_quantity',expected:1,actual:0});continue;
      }
      compareMetric(findings,'excel_physical_event_ng',key,'physical_ng_quantity',
        event.physical_ng_quantity,totals.has(key)?totals.get(key).value:0,identity);
    }
  }
  return {success:findings.length===0,read_only:true,finding_count:findings.length,findings};
}

module.exports={DIMENSIONS,reconcileProductionSnapshot,requireProductionDatasets,PRODUCTION_SOURCE_DATASETS,PRODUCTION_EXCEL_DATASETS};
