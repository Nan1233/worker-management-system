const db = require('../config/db');
const { clearWorkerProfile } = require('../utils/workerProfileCache');
const { getActorProcessScope, assertProcessScope, assertProcessesScope, scopeSql } = require('../services/processAuthorizationService');
const { revokeAllUserFamilies } = require('../services/refreshSessionService');
const { validateMasterNumeric } = require('../services/masterNumericValidationService');
const { masterDataCache } = require('../utils/masterDataCache');

const TABLES = {
  processes: { table:'processes', fields:['process_code','process_name','description','status'], required:['process_code','process_name'], order:'process_name' },
  defects: { table:'defect_types', fields:['process_id','defect_code','defect_name','sort_order','status'], required:['process_id','defect_code','defect_name'], order:'process_id, sort_order, defect_name' },
  deductions: { table:'deduction_types', fields:['process_id','deduction_code','deduction_name','sort_order','status'], required:['process_id','deduction_code','deduction_name'], order:'process_id, sort_order, deduction_name' },
  machines: { table:'machines', fields:['process_id','machine_code','machine_name','status','max_workers_per_machine'], required:['process_id','machine_code','machine_name'], order:'process_id, machine_code' },
  standards: { table:'product_standards', fields:['process_id','work_type','product_code','standard_output','status','gc_kqd_first_enabled'], required:['process_id','product_code','standard_output'], order:'process_id, product_code' }
};

// Serverless TiDB cannot expand object bindings in SQL SET ? statements.
function masterWriteFields(cfg, payload) {
  const fields = cfg.fields.filter(field => Object.prototype.hasOwnProperty.call(payload, field));
  return {fields, values: fields.map(field => payload[field])};
}
const PROCESS_BOUND_RESOURCES = new Set(['defects','deductions','machines','standards']);
const LEAD_MANAGER_MASTER_RESOURCES = new Set(['machines','standards','deductions']);

function authErrorResponse(res, error) {
  if (error?.status === 403 || error?.statusCode === 403) {
    return res.status(403).json({ success:false, code:error.code || 'PROCESS_SCOPE_FORBIDDEN', message:error.message });
  }
  return null;
}

async function assertMasterResourceScope(actor, cfg, id, executor) {
  if (cfg.table === 'processes') {
    await assertProcessScope(actor, id, { executor, action:'MASTER_RESOURCE' });
    return Number(id);
  }
  const [rows] = await executor.query(`SELECT id, process_id FROM ${cfg.table} WHERE id=? LIMIT 1`, [Number(id)]);
  if (!rows.length) return null;
  await assertProcessScope(actor, rows[0].process_id, { executor, action:'MASTER_RESOURCE' });
  return Number(rows[0].process_id);
}

async function assertCanManageWorker(actor, workerId, executor, { requireAllAssignments = false } = {}) {
  if (actor?.role === 'admin') return true;
  const [assigned] = await executor.query('SELECT process_id FROM worker_processes WHERE worker_id=? ORDER BY process_id', [Number(workerId)]);
  const targetIds = assigned.map((row) => Number(row.process_id)).filter(Boolean);
  if (!targetIds.length) throw Object.assign(new Error('Công nhân chưa có công đoạn thuộc phạm vi phụ trách'), { status:403, code:'PROCESS_SCOPE_FORBIDDEN' });
  const scope = await getActorProcessScope(actor, executor);
  if (scope.type === 'ALL') return true;
  const allowed = targetIds.filter((id) => scope.processIds.has(id));
  if (!allowed.length || (requireAllAssignments && allowed.length !== targetIds.length)) {
    throw Object.assign(new Error('Công nhân có phân công ngoài phạm vi phụ trách'), { status:403, code:'PROCESS_SCOPE_FORBIDDEN' });
  }
  return true;
}

function requireMasterPermission(req, res) {
  // Tổ trưởng dùng đúng 3 nhóm master như Quản lý.
  if (req.user?.role === 'lead' && !LEAD_MANAGER_MASTER_RESOURCES.has(String(req.params.resource || ''))) {
    res.status(403).json({ success:false, code:'MASTER_RESOURCE_FORBIDDEN', message:'Tổ trưởng chỉ được quản lý Máy móc, Sản phẩm và Trừ giờ' });
    return false;
  }
  return true;
}

function requireAdminForManagers(req, res) {
  if (req.params.resource === 'managers' && req.user?.role !== 'admin') {
    res.status(403).json({ success:false, message:'Chỉ quản trị viên được quản lý tài khoản manager' });
    return false;
  }
  return true;
}

async function assertGcMachineCode(processId, machineCode, executor = db.promise(), capacity = undefined) {
  const code = String(machineCode ?? '').trim();
  const [processRows] = await executor.query(
    "SELECT process_code FROM processes WHERE id=? LIMIT 1",
    [Number(processId)]
  );
  const isGc = String(processRows[0]?.process_code || '').trim().toUpperCase() === 'GC';
  if (capacity !== undefined && !isGc) throw Object.assign(new Error('Chỉ cấu hình số người trên máy Gia công'), {status:422,code:'GC_MACHINE_CAPACITY_PROCESS_INVALID'});
  if (isGc && /^\d+$/.test(code)) {
    throw Object.assign(
      new Error('Mã máy công đoạn GC phải có tiền tố C hoặc ML; không chấp nhận mã số thuần như 2 hoặc 15'),
      { status: 400, code: 'GC_MACHINE_CODE_INVALID' }
    );
  }
}

function config(req, res) {
  const value = TABLES[req.params.resource];
  if (!value) {
    res.status(404).json({ success:false, message:'Danh mục quản trị không tồn tại' });
    return null;
  }
  return value;
}

function cleanPayload(body, cfg, partial=false) {
  const payload = {};
  for (const field of cfg.fields) {
    if (Object.prototype.hasOwnProperty.call(body || {}, field)) payload[field] = body[field];
  }
  if (!partial) {
    for (const field of cfg.required) {
      if (payload[field] === undefined || payload[field] === null || String(payload[field]).trim() === '') {
        const error = new Error(`Thiếu trường bắt buộc: ${field}`); error.status = 400; throw error;
      }
    }
  }
  if ('status' in payload && !['active','inactive'].includes(payload.status)) {
    const error = new Error('Trạng thái không hợp lệ'); error.status = 400; throw error;
  }
  if ('process_id' in payload) payload.process_id = validateMasterNumeric('process_id', payload.process_id).value;
  if ('max_workers_per_machine' in payload) {
    const raw=payload.max_workers_per_machine;
    if (![1,2,'1','2'].includes(raw)) throw Object.assign(new Error('Số công nhân tối đa trên máy Gia công phải là 1 hoặc 2'), {status:422,code:'GC_MACHINE_CAPACITY_INVALID'});
    payload.max_workers_per_machine=Number(raw);
  }
  if ('gc_kqd_first_enabled' in payload) {
    if (![0,1,'0','1'].includes(payload.gc_kqd_first_enabled)) throw Object.assign(new Error('Cấu hình KQD lần 1 phải là 0 hoặc 1'), {status:422,code:'GC_KQD_POLICY_INVALID'});
    payload.gc_kqd_first_enabled=Number(payload.gc_kqd_first_enabled);
  }
  if ('sort_order' in payload) payload.sort_order = validateMasterNumeric('sort_order', payload.sort_order).value;
  if ('standard_output' in payload) {
    try {
      payload.standard_output = validateMasterNumeric('standard_output', payload.standard_output).value;
    } catch (error) {
      if (/^MASTER_NUMERIC_/.test(String(error?.code || ''))) error.message = 'Định mức phải là số dương hợp lệ';
      throw error;
    }
  }
  return payload;
}

exports.list = async (req, res, next) => {
  try {
    if (req.params.resource === 'managers') return res.status(410).json({success:false,message:'Chức năng manager đã chuyển sang Quản lý người dùng'});
    if (!requireMasterPermission(req,res) || !requireAdminForManagers(req,res)) return;
    const cfg = config(req,res); if (!cfg) return;
    const scope = await getActorProcessScope(req.user);
    if (cfg.table === 'processes') {
      const scoped = scopeSql(scope, 't.id', []);
      const [rows] = await db.promise().query(`SELECT t.* FROM processes t WHERE 1=1 ${scoped.clause} ORDER BY ${cfg.order}`, scoped.params);
      return res.json({ success:true, data:rows });
    }
    const scoped = scopeSql(scope, 't.process_id', []);
    const [rows] = await db.promise().query(
      `SELECT t.*, p.process_code, p.process_name FROM ${cfg.table} t LEFT JOIN processes p ON p.id=t.process_id WHERE 1=1 ${scoped.clause} ORDER BY ${cfg.order}`,
      scoped.params
    );
    const data = req.params.resource === 'standards'
      ? rows.map((row) => ({ ...row, standard_output: Number(row.standard_output) }))
      : rows;
    return res.json({ success:true, data });
  } catch (error) {
    if (authErrorResponse(res,error)) return;
    next(error);
  }
};

exports.create = async (req,res,next) => {
  try {
    if (!requireMasterPermission(req,res) || !requireAdminForManagers(req,res)) return;
    if (req.params.resource === 'managers') return res.status(410).json({success:false,message:'Chức năng manager đã chuyển sang Quản lý người dùng'});
    const cfg=config(req,res); if(!cfg) return;
    const payload=cleanPayload(req.body,cfg);
    if ('gc_kqd_first_enabled' in payload && req.user?.role !== 'admin') return res.status(403).json({success:false,code:'GC_KQD_POLICY_FORBIDDEN',message:'Chỉ admin được cấu hình KQD lần 1'});
    if (cfg.table === 'processes' && req.user?.role !== 'admin') {
      return res.status(403).json({success:false,code:'PROCESS_SCOPE_FORBIDDEN',message:'Chỉ admin được tạo công đoạn'});
    }
    if (PROCESS_BOUND_RESOURCES.has(req.params.resource)) {
      await assertProcessScope(req.user, payload.process_id, { action:'MASTER_CREATE' });
    }
    if (req.params.resource === 'machines') {
      await assertGcMachineCode(payload.process_id, payload.machine_code, db.promise(), payload.max_workers_per_machine);
    }
    if (req.params.resource === 'standards') {
      // work_type is NOT NULL in TiDB; older clients may omit it.
      payload.work_type = String(payload.work_type || '').trim() || 'standard';
      payload.product_code = String(payload.product_code || '').trim();
      if (!payload.product_code) {
        return res.status(400).json({success:false,code:'PRODUCT_CODE_REQUIRED',message:'Vui lòng nhập mã sản phẩm'});
      }
    }
    const {fields, values} = masterWriteFields(cfg,payload);
    try {
      const [result] = await db.promise().query(`INSERT INTO ${cfg.table} (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`, values);
      if (cfg.table === 'machines') masterDataCache.deleteByPrefix('machines:');
      return res.status(201).json({success:true,message:'Tạo mới thành công',data:{id:result.insertId}});
    } catch(error) {
      const code = error?.code || error?.cause?.code || error?.details?.code;
      if(code === 'ER_DUP_ENTRY' || code === 1062) return res.status(409).json({success:false,code:'MASTER_DUPLICATE',message:'Mã hoặc dữ liệu đã tồn tại'});
      if(['ER_NO_DEFAULT_FOR_FIELD','ER_BAD_NULL_ERROR','ER_DATA_TOO_LONG','ER_WARN_DATA_OUT_OF_RANGE'].includes(code)) return res.status(422).json({success:false,code:'MASTER_INVALID_FIELD',message:'Dữ liệu định mức không hợp lệ'});
      return next(error);
    }
  } catch(error) { res.status(error.status||error.statusCode||400).json({success:false,code:error.code||undefined,message:error.message}); }
};

exports.update = async (req,res,next) => {
  try {
    if (!requireMasterPermission(req,res) || !requireAdminForManagers(req,res)) return;
    if (req.params.resource === 'managers') return res.status(410).json({success:false,message:'Chức năng manager đã chuyển sang Quản lý người dùng'});
    const cfg=config(req,res); if(!cfg) return;
    const id=Number(req.params.id); if(!Number.isInteger(id)||id<=0) return res.status(400).json({success:false,message:'ID không hợp lệ'});
    const payload=cleanPayload(req.body,cfg,true);
    if ('gc_kqd_first_enabled' in payload && req.user?.role !== 'admin') return res.status(403).json({success:false,code:'GC_KQD_POLICY_FORBIDDEN',message:'Chỉ admin được cấu hình KQD lần 1'});
    if(!Object.keys(payload).length) return res.status(400).json({success:false,message:'Không có dữ liệu cập nhật'});
    if (cfg.table === 'processes' && req.user?.role !== 'admin') {
      return res.status(403).json({success:false,code:'PROCESS_SCOPE_FORBIDDEN',message:'Chỉ admin được sửa công đoạn'});
    }
    const connection = await db.promise().getConnection();
    try {
      await connection.beginTransaction();
      // Capacity changes share the machine master lock with submit/edit/restore.
      // Acquire it BEFORE any consistent read creates a REPEATABLE READ snapshot.
      // A later plain overlap query must see the restore that released this lock.
      if (req.params.resource === 'machines') {
        await connection.query('SELECT id FROM machines WHERE id=? FOR UPDATE', [id]);
      }
      const existingProcessId = await assertMasterResourceScope(req.user, cfg, id, connection);
      if (existingProcessId === null) { await connection.rollback(); return res.status(404).json({success:false,message:'Không tìm thấy dữ liệu'}); }
      if ('process_id' in payload && PROCESS_BOUND_RESOURCES.has(req.params.resource)) {
        await assertProcessScope(req.user, payload.process_id, { executor:connection, action:'MASTER_UPDATE_TARGET' });
      }
      if (req.params.resource === 'machines') {
        const targetProcessId = 'process_id' in payload ? payload.process_id : existingProcessId;
        const [machineRows] = await connection.query('SELECT machine_code FROM machines WHERE id=? LIMIT 1', [id]);
        const targetMachineCode = 'machine_code' in payload ? payload.machine_code : machineRows[0]?.machine_code;
        await assertGcMachineCode(targetProcessId, targetMachineCode, connection, payload.max_workers_per_machine);
        // Lock the same master row before changing its participation policy.
        const [capacityRows] = await connection.query('SELECT COALESCE(max_workers_per_machine,1) AS capacity FROM machines WHERE id=? FOR UPDATE', [id]);
        const currentCapacity = Number(capacityRows[0]?.capacity ?? 1);
        if (targetProcessId !== existingProcessId && currentCapacity === 2) {
          throw Object.assign(new Error('Đưa cấu hình máy về một công nhân trước khi chuyển công đoạn'), {status:409,code:'GC_MACHINE_CAPACITY_MOVE_CONFLICT'});
        }
        if (currentCapacity === 2 && payload.max_workers_per_machine === 1) {
          // Match GC admission's gross participation budget, not invented intervals.
          // Master lock serializes admission, edits and restores. Exclude approved
          // temp copies, and fail closed on unknown historical durations.
          const occupied=[];
          for(const temp of [true,false]){
            const reports=temp?'production_reports_temp':'production_reports';
            const lines=temp?'production_temp_machine_lines':'production_report_machine_lines';
            const fk=temp?'temp_report_id':'report_id';
            const status=temp?"r.status NOT IN ('deleted','rejected','approved')":"r.status='approved'";
            const [rows]=await connection.query(
              `SELECT r.worker_id,r.work_date,UPPER(TRIM(r.shift)) shift,ml.machine_time_hours,ml.deduction_time_hours
                FROM ${lines} ml JOIN ${reports} r ON r.id=ml.${fk}
                WHERE r.process_id=? AND ${status} AND (ml.machine_id=? OR UPPER(TRIM(ml.machine_code))=UPPER(TRIM(?))) FOR UPDATE`,
              [existingProcessId,id,machineRows[0]?.machine_code]);
            occupied.push(...rows);
          }
          const totals=new Map();
          const validHours=v=>v!=null&&String(v).trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=0;
          for(const row of occupied){
            const gross=Number(row.machine_time_hours);
            const date=row.work_date instanceof Date?row.work_date.toISOString().slice(0,10):String(row.work_date??'').slice(0,10);
            const key=date+':'+row.shift;
            if(!validHours(row.machine_time_hours)||gross>12+1e-9||!date||!['A','B','C','D'].includes(row.shift)||
              !Number.isSafeInteger(Number(row.worker_id))||Number(row.worker_id)<=0||
              (row.deduction_time_hours!=null&&(!validHours(row.deduction_time_hours)||Number(row.deduction_time_hours)>gross+1e-9)))
              throw Object.assign(new Error('GC: dữ liệu thời lượng lịch sử không hợp lệ'),{status:409,code:'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT'});
            totals.set(key,(totals.get(key)||0)+gross);
          }
          if([...totals.values()].some(hours=>hours>12+1e-9))
            throw Object.assign(new Error('GC: tổng thời lượng tham gia vượt 12 giờ khi giảm capacity'),{status:409,code:'GC_MACHINE_CAPACITY_REDUCTION_CONFLICT'});
        }
      }
      const {fields,values} = masterWriteFields(cfg,payload);
      const [result] = await connection.query(`UPDATE ${cfg.table} SET ${fields.map(field => field + '=?').join(', ')} WHERE id=?`,[...values,id]);
      await connection.commit();
      if (cfg.table === 'machines') masterDataCache.deleteByPrefix('machines:');
      return res.json({success:true,message:'Cập nhật thành công'});
    } catch (error) {
      try { await connection.rollback(); } catch (_) {}
      if (error?.code === 'ER_DUP_ENTRY') return res.status(409).json({success:false,message:'Mã hoặc dữ liệu đã tồn tại'});
      if (authErrorResponse(res,error)) return;
      throw error;
    } finally { connection.release(); }
  } catch(error) { res.status(error.status||error.statusCode||400).json({success:false,code:error.code||undefined,message:error.message}); }
};

exports.remove = async (req,res,next) => {
  try {
    if (!requireMasterPermission(req,res) || !requireAdminForManagers(req,res)) return;
    if (req.params.resource === 'managers') return res.status(410).json({success:false,message:'Chức năng manager đã chuyển sang Quản lý người dùng'});
    const cfg=config(req,res); if(!cfg) return;
    const id=Number(req.params.id); if(!Number.isInteger(id)||id<=0) return res.status(400).json({success:false,message:'ID không hợp lệ'});
    if (cfg.table === 'processes' && req.user?.role !== 'admin') return res.status(403).json({success:false,code:'PROCESS_SCOPE_FORBIDDEN',message:'Chỉ admin được ngừng công đoạn'});
    const connection=await db.promise().getConnection();
    try {
      await connection.beginTransaction();
      const processId=await assertMasterResourceScope(req.user,cfg,id,connection);
      if(processId===null){await connection.rollback();return res.status(404).json({success:false,message:'Không tìm thấy dữ liệu'});}
      const [result]=await connection.query(`UPDATE ${cfg.table} SET status='inactive' WHERE id=?`,[id]);
      await connection.commit();
      return res.json({success:true,message:'Đã ngừng sử dụng dữ liệu'});
    } catch(error){try{await connection.rollback();}catch(_){} if(authErrorResponse(res,error))return; throw error;}
    finally{connection.release();}
  } catch(error){next(error);}
};

exports.updateWorker = async (req,res,next) => {
  const id=Number(req.params.id);
  const allowed=['worker_code','phone','department','position','training_percent','status'];
  const payload={}; for(const key of allowed) if(Object.prototype.hasOwnProperty.call(req.body||{},key)) payload[key]=req.body[key];
  if ('training_percent' in payload) {
    payload.training_percent=Number(payload.training_percent);
    if (!Number.isFinite(payload.training_percent)||payload.training_percent<0||payload.training_percent>100) return res.status(400).json({success:false,message:'% học việc phải từ 0 đến 100'});
  }
  if ('status' in payload && !['active','inactive'].includes(payload.status)) return res.status(400).json({success:false,message:'Trạng thái không hợp lệ'});
  if (!Object.keys(payload).length) return res.status(400).json({success:false,message:'Không có dữ liệu cập nhật'});

  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [workers] = await connection.query('SELECT user_id FROM workers WHERE id=? LIMIT 1',[id]);
    await assertCanManageWorker(req.user, id, connection);
    if (!workers.length) {
      await connection.rollback();
      return res.status(404).json({success:false,message:'Không tìm thấy công nhân'});
    }
    await connection.query('UPDATE workers SET ? WHERE id=?',[payload,id]);
    if ('status' in payload) {
      await connection.query('UPDATE users SET status=? WHERE id=?',[payload.status,workers[0].user_id]);
      if (payload.status === 'inactive') {
        await revokeAllUserFamilies(workers[0].user_id, { executor: connection });
      }
    }
    await connection.commit();
    return res.json({success:true,message:'Cập nhật công nhân thành công'});
  } catch(error) {
    try { await connection.rollback(); } catch (_) {}
    if(error?.code==='ER_DUP_ENTRY') return res.status(409).json({success:false,message:'Mã công nhân đã tồn tại'});
    return next(error);
  } finally {
    connection.release();
  }
};

exports.setWorkerProcesses = async (req, res, next) => {
  const workerId = Number(req.params.id);
  const processIds = [...new Set((req.body?.process_ids || []).map(Number).filter(Number.isInteger))];

  if (!Number.isInteger(workerId) || workerId <= 0) {
    return res.status(400).json({ success:false, message:'ID công nhân không hợp lệ' });
  }

  const connection = await db.promise().getConnection();
  try {
    await connection.beginTransaction();
    const [workers] = await connection.query('SELECT user_id FROM workers WHERE id=? LIMIT 1', [workerId]);
    if (!workers.length) {
      await connection.rollback();
      return res.status(404).json({ success:false, message:'Không tìm thấy công nhân' });
    }
    await assertCanManageWorker(req.user, workerId, connection, { requireAllAssignments:true });
    await assertProcessesScope(req.user, processIds, { executor:connection, action:'WORKER_PROCESS_ASSIGNMENT', allowEmpty:true });

    if (processIds.length) {
      const [activeProcesses] = await connection.query(
        `SELECT id FROM processes WHERE id IN (?) AND status='active'`,
        [processIds]
      );
      if (activeProcesses.length !== processIds.length) {
        await connection.rollback();
        return res.status(400).json({ success:false, message:'Có công đoạn không tồn tại hoặc đã ngừng hoạt động' });
      }
    }

    await connection.query('DELETE FROM worker_processes WHERE worker_id=?', [workerId]);
    if (processIds.length) {
      await connection.query(
        'INSERT INTO worker_processes (worker_id,process_id) VALUES ?',
        [processIds.map((processId) => [workerId, processId])]
      );
    }

    await connection.commit();
    clearWorkerProfile(workers[0].user_id);
    return res.json({
      success:true,
      message: processIds.length ? 'Cập nhật phân công thành công' : 'Đã xóa phân công công đoạn'
    });
  } catch (error) {
    try { await connection.rollback(); } catch (_) {}
    return next(error);
  } finally {
    connection.release();
  }
};