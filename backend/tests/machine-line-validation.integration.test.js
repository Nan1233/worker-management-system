const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createMachineLineValidator
} = require('../services/machineLineValidationService');

const machines = [
  { id: 101, process_id: 1, machine_code: 'CAT-01', status: 'active' },
  { id: 102, process_id: 1, machine_code: 'CAT-02', status: 'active' }
];

const products = [
  {
    id: 201,
    machine_id: 101,
    process_id: 1,
    product_code: 'QC5-1657',
    status: 'active',
    default_standard_output: 100,
    machine_standard_output: 100,
    standard_time_seconds: 36,
  },
  {
    id: 202,
    machine_id: 102,
    process_id: 1,
    product_code: 'QC5-1657',
    status: 'active',
    default_standard_output: 100,
    machine_standard_output: 100,
    standard_time_seconds: 36,
  },
  {
    id: 203,
    machine_id: 101,
    process_id: 1,
    product_code: 'QC5-1658',
    status: 'active',
    default_standard_output: 120,
    machine_standard_output: 120,
    standard_time_seconds: 30,
  }
];


const defectTypes = [
  { id: 501, process_id: 1, defect_code: 'KQD', defect_name: 'KQD', status: 'active' },
  { id: 502, process_id: 1, defect_code: 'BAVIA', defect_name: 'Bavia', status: 'active' },
];

const createQueryMock = () => async (sql, params = []) => {
  const normalizedSql = String(sql).replace(/\s+/g, ' ').trim().toLowerCase();

  if (normalizedSql.includes('from machines')) {
    const processId = Number(params[0]);
    return machines
      .filter((machine) => Number(machine.process_id) === processId && String(machine.status).toLowerCase() === 'active')
      .map(({ id, machine_code }) => ({ id, machine_code }));
  }

  if (normalizedSql.includes('from defect_types')) {
    const processId = Number(params[0]);
    return defectTypes.filter((item) => item.process_id === processId && item.status === 'active');
  }

  if (normalizedSql.includes('from product_standards')) {
    const machineId = Number(params[0]);
    const processId = Number(params[1]);
    const productCode = String(params[2] || '').trim().toUpperCase();

    return products
      .filter((product) => (
        Number(product.machine_id) === machineId
        && Number(product.process_id) === processId
        && String(product.product_code).trim().toUpperCase() === productCode
        && String(product.status).toLowerCase() === 'active'
      ))
      .map((product) => ({
        id: product.id,
        product_code: product.product_code,
        default_standard_output: product.default_standard_output,
        machine_standard_output: product.machine_standard_output,
        standard_time_seconds: product.standard_time_seconds,
      }));
  }

  throw new Error(`Test query chưa được mock: ${normalizedSql}; params=${JSON.stringify(params)}`);
};

const validate = createMachineLineValidator({
  query: createQueryMock(),
  standardResolver: {
    resolveStandard: async ({ processId, productCode, machineId, machineCode, workDate }) => {
      assert.equal(workDate, '2026-08-10');
      const product = products.find((item) => Number(item.process_id) === Number(processId) && Number(item.machine_id) === Number(machineId) && item.product_code === productCode);
      if (!product) throw new Error('Không có định mức test');
      return {
        productStandardId: product.id, standardVersionId: 301, machineStandardId: 401 + Number(machineId),
        productCode: product.product_code, machineId, machineCode, standardOutput: product.machine_standard_output,
        standardTimeSeconds: product.standard_time_seconds, source: 'MACHINE'
      };
    }
  }
});

test('multi-machine line validates DB master data and counts every NG defect', async () => {
  const result = await validate({
    processId: 1,
    workDate: '2026-08-10',
    operationMode: 'MACHINE',
    maxMachines: 4,
    machineLines: [
      {
        machine_code: 'CAT-01',
        product_code: 'QC5-1657',
        machine_time_hours: 1,
        ok_quantity: 90,
        ng_quantity: 10,
        defects: [
          { defect_code: 'KQD', defect_name: 'KQD', quantity: 2 },
          { defect_code: 'BAVIA', defect_name: 'Bavia', quantity: 8 }
        ]
      }
    ]
  });

  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0].machine_id, 101);
  assert.equal(result.lines[0].standard_output, 100);
  assert.equal(result.lines[0].counted_output, 100);
  assert.equal(result.lines[0].earned_standard_hours, 1);
  assert.equal(result.totals.totalOk, 90);
  assert.equal(result.totals.totalNg, 10);
  assert.equal(result.totals.totalCounted, 100);
});

test('same physical machine can run multiple product codes and sums each run time; mismatched NG is still rejected', async () => {
  const repeatedMachine = await validate({
    processId: 1,
    workDate: '2026-08-10',
    operationMode: 'MACHINE',
    machineLines: [
      {
        machine_code: 'CAT-01',
        product_code: 'QC5-1657',
        actual_time_hours: 1,
        machine_time_hours: 1,
        ok_quantity: 10,
        ng_quantity: 0,
        defects: []
      },
      {
        machine_code: 'cat-01',
        product_code: 'QC5-1658',
        actual_time_hours: 1.5,
        machine_time_hours: 1.5,
        ok_quantity: 20,
        ng_quantity: 0,
        defects: []
      }
    ]
  });

  assert.equal(repeatedMachine.valid, true);
  assert.equal(repeatedMachine.lines.length, 2);
  assert.equal(repeatedMachine.lines[0].machine_id, repeatedMachine.lines[1].machine_id);
  assert.deepEqual(repeatedMachine.lines.map((line) => line.product_code), ['QC5-1657', 'QC5-1658']);
  assert.equal(repeatedMachine.totals.totalMachineHours, 2.5);
  assert.equal(repeatedMachine.totals.totalOk, 30);

  const mismatchedNg = await validate({
    processId: 1,
    workDate: '2026-08-10',
    operationMode: 'MACHINE',
    machineLines: [
      {
        machine_code: 'CAT-01',
        product_code: 'QC5-1657',
        machine_time_hours: 1,
        ok_quantity: 90,
        ng_quantity: 10,
        defects: [{ defect_code: 'BAVIA', defect_name: 'Bavia', quantity: 9 }]
      }
    ]
  });

  assert.equal(mismatchedNg.valid, false);
  assert.match(mismatchedNg.errors['machine_lines.0.defects'], /phải bằng tổng chi tiết lỗi NG/);
});

test('unconfigured KQD-like machine defect is rejected by master-data validation', async () => {
  const result = await validate({
    processId: 1,
    workDate: '2026-08-10',
    operationMode: 'MACHINE',
    maxMachines: 4,
    machineLines: [{
      machine_code: 'CAT-01',
      product_code: 'QC5-1657',
      machine_time_hours: 1,
      ok_quantity: 90,
      ng_quantity: 10,
      defects: [
        { defect_code: 'KQD_TEST', defect_name: 'KQD test chưa cấu hình', quantity: 4 },
        { defect_code: 'BAVIA', defect_name: 'Bavia', quantity: 6 }
      ]
    }]
  });
  assert.equal(result.valid, false);
  assert.match(result.errors['machine_lines.0.defects'], /không tồn tại hoặc không duy nhất trong công đoạn/i);
});

test('same validator reloads warmed historical standards after master changes between requests', async () => {
  let rate=100, version=501, warmReads=0;
  const query=async(sql)=>{
    if(sql.includes('FROM machines'))return [{id:71,machine_code:'DO-M1',process_code:'DO',is_automatic:0,max_workers_per_machine:1}];
    if(sql.includes('FROM product_machine_standards'))return [];
    if(sql.includes('FROM product_standards'))return [{product_standard_id:81,product_code:'DO-P1',encoding_code:null,work_type:'DO',standard_output:rate,status:'active'}];
    if(sql.includes('FROM product_standard_versions')){
      if(sql.includes('TRIM(product_code) IN'))warmReads++;
      return [{id:version,process_id:3,product_code:'DO-P1',standard_output:rate,version_no:version-500,effective_from:'2026-01-01',effective_to:null,status:'active'}];
    }
    throw Error('Unexpected query: '+sql);
  };
  const validate=createMachineLineValidator({query});
  const input={processId:3,workDate:'2026-08-10',operationMode:'MACHINE',machineLines:[{machine_code:'DO-M1',product_code:'DO-P1',machine_time_hours:1,ok_quantity:50,ng_quantity:0,defects:[],deductions:[]}]};
  const first=await validate(input);
  assert.equal(first.valid,true,JSON.stringify(first.errors));
  assert.equal(first.lines[0].standard_output,100);
  assert.equal(first.lines[0].standard_version_id,501);
  // Simulate a committed correction of the effective master interval: the
  // previous row is no longer effective and a new version is authoritative.
  rate=125;version=502;
  const second=await validate(input);
  assert.equal(second.valid,true,JSON.stringify(second.errors));
  assert.equal(second.lines[0].standard_output,125);
  assert.equal(second.lines[0].standard_version_id,502);
  assert.equal(warmReads,2);
  assert.equal(first.lines[0].standard_output,100,'prior result stays immutable');
});


test('CAN rejects invalid deduction and actual hours before querying master data', async () => {
 const validateCan = createMachineLineValidator({query:async()=>{throw Error('invalid input must not query DB')}});
 const base={machine_code:'CAN-01',product_code:'P1',actual_time_hours:2,machine_time_hours:2,ok_quantity:12.35,ng_quantity:0,defects:[],deductions:[]};
 for(const [patch,field] of [
  [{deductions:[{hours:-1}]},'deductions'],
  [{deductions:[{hours:'invalid'}]},'deductions'],
  [{actual_time_hours:'invalid'},'actual_time_hours'],
  [{actual_time_hours:null,machine_time_hours:'invalid'},'actual_time_hours']
 ]) {
  const result=await validateCan({processId:8,machineLines:[{...base,...patch}]});
  assert.equal(result.valid,false);
  assert.ok(result.errors['machine_lines.0.'+field]);
 }
});


test('CAN rejects corrupted stored deductions and nondecimal hour strings before DB access',async()=>{
 const validateCan=createMachineLineValidator({query:async()=>{throw Error('must not query DB')}});
 const base={machine_code:'CAN-01',product_code:'P1',actual_time_hours:2,machine_time_hours:2,ok_quantity:12.35,ng_quantity:0,defects:[]};
 for(const patch of [{deductions_json:'{broken'},{deductions_json:'{}'},{deductions_json:'[{"hours":-1}]'},{deductions:[{hours:'0x10'}]},{actual_time_hours:'0x2'},{actual_time_hours:true}]){
  const result=await validateCan({processId:8,machineLines:[{...base,...patch}]});assert.equal(result.valid,false);
 }
});


test('CAN validator preserves explicit overnight intervals and rejects invalid occupancy hours',async()=>{
 const validate=createMachineLineValidator({query:async(sql)=>{
  if(sql.includes('FROM machines'))return [{id:81,machine_code:'CAN-01',process_code:'CAN'}];
  if(sql.includes('FROM deduction_types'))return [{id:91,deduction_code:'D1',deduction_name:'D1'}];
  throw Error('Unexpected SQL: '+sql);
 },standardResolver:{resolveStandard:async()=>({productCode:'P1',productStandardId:101,standardVersionId:201,standardOutput:100,source:'PRODUCT'})}});
 const line={machine_code:'CAN-01',product_code:'P1',actual_time_hours:1,machine_time_hours:1.5,deductions:[{deduction_type_id:91,hours:.5}],ok_quantity:12.35,ng_quantity:0,defects:[],participation_start_at:'2026-12-13 23:00:00',participation_end_at:'2026-12-14 01:00:00'};
 const run=(patch={},report={shift:'B'})=>validate({processId:8,workDate:'2026-12-13',report,operationMode:'MACHINE',machineLines:[{...line,...patch}]});
 const result=await run();assert.equal(result.valid,true,JSON.stringify(result.errors));
 assert.equal(result.lines[0].participation_start_at,'2026-12-13 23:00:00.000');
 assert.equal(result.lines[0].participation_end_at,'2026-12-14 01:00:00.000');
 assert.equal(result.lines[0].machine_time_hours,1.5);assert.equal(result.lines[0].deduction_time_hours,.5);
 for(const patch of [{participation_start_at:' ',participation_end_at:''},{participation_start_at:'',participation_end_at:''},{participation_end_at:null},{participation_start_at:'2026-12-12 23:00:00'},{participation_end_at:'2026-12-14 11:01:00'},{participation_end_at:'2026-12-13 23:30:00'},{participation_start_at:'2026-02-30 23:00:00'}]){
  const invalid=await run(patch);assert.equal(invalid.valid,false);assert.ok(invalid.errors['machine_lines.0.participation_interval']);
 }
 assert.equal((await run({}, {shift:'INVALID'})).valid,false);
 const legacy=await run({participation_start_at:null,participation_end_at:null});assert.equal(legacy.valid,true,JSON.stringify(legacy.errors));assert.equal(legacy.lines[0].participation_start_at,null);assert.equal(legacy.lines[0].participation_end_at,null);
});
