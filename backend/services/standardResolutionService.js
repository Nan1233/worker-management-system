const defaultQuery = async (sql, params = []) => {
  const db = require('../config/db');
  const [rows] = await db.promise().query(sql, params);
  return rows;
};

const { gcWorkTypeLabel, queryWithOptionalGcWorkType } = require('../utils/gcMachineWorkType');

const { businessError, normalizeWorkDate, positiveDecimal, sameDecimal, assertEffectiveOnDate, chooseHistoricalVersion, normalizeWorkType, normalizeRequestedWorkType, assertStandardSnapshotConsistency } = require('../domain/standardResolutionPolicy');

const { storedWorkTypeSql, createProductStandardLookup } = require('../models/productStandardLookupModel');

function createStandardResolver({query=defaultQuery,cacheResults=true,batchExactHistory=false}={}) {
  const productCache=new Map(), standardCache=new Map();
  // Per-request lookup caches filled only by warmUp(). The shared runtime resolver never calls warmUp,
  // so long-lived isolates cannot serve stale machine/alias/standard rows from them.
  const warmMachines=new Map(), warmMachineStandards=new Map();
  const warmStandards=new Map(), warmVersions=new Map();
  const sqlTrim=(value)=>String(value??'').replace(/^ +| +$/g,'');
  const machineLookupKey=(pid,id,code)=>`${pid}|${id||''}|${String(code||'').trim()}`;
  const findProductRows = createProductStandardLookup({query, warmStandards, sqlTrim});
  function pickExactRow(rows,product){if(!Array.isArray(rows)||rows.length<2)return null;const wanted=normalizeCode(product);const exact=rows.filter(row=>normalizeCode(row?.product_code)===wanted||normalizeCode(row?.encoding_code)===wanted);return exact.length===1?exact[0]:null;}
  function normalizeCode(value){return String(value||'').trim().toUpperCase();}
  async function selectProductRow(pid,product,workDate,{allowAutoAlias=false,workType=null,includeInactive=false}={}){const lookupOptions={includeInactive};const rows=await findProductRows(pid,product,workType,lookupOptions);
    // MAI/DO: product identity is scoped by process_id, never by machine.
    // Prefer the explicitly labeled master record over legacy blank work_type,
    // but only for NEW submissions. Historical snapshots must retain their IDs.
    // Multiple explicit records remain ambiguous (fail closed).
    if(!includeInactive && [2,3].includes(Number(pid)) && rows.length>1){
      const expected=Number(pid)===2?'MAI':'DO';
      const matching=rows.filter(row=>{
        const label=String(row.work_type||'').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/Đ/g,'D');
        return label===expected;
      });
      if(matching.length===1)return matching[0];
      if(matching.length>1)throw businessError('STANDARD_EFFECTIVE_RANGE_CONFLICT',`Có nhiều định mức khả dĩ cho sản phẩm ${product} trong cùng công đoạn`,{process_id:pid,product_code:product,conflicting_standard_ids:matching.map(row=>Number(row.product_standard_id))});
    }
    if(rows.length===1)return rows[0];const exact=pickExactRow(rows,product);if(exact)return exact;if(rows.length>1)throw businessError('STANDARD_EFFECTIVE_RANGE_CONFLICT',`Có nhiều định mức khả dĩ cho sản phẩm ${product} trong cùng công đoạn`,{process_id:pid,product_code:product,work_type:workType||null,conflicting_standard_ids:rows.map(row=>Number(row?.product_standard_id)).filter(Number.isFinite)});const resolveUniqueAutoCaseVariant=async(autoCode)=>{if(!/-AUTO$/i.test(autoCode))return null;const normalizedWorkType=normalizeWorkType(workType);const workTypeSql=storedWorkTypeSql(normalizedWorkType);const statusSql=includeInactive?'':` AND ps.status='active'`;const candidates=await query(`SELECT id AS product_standard_id, product_code, encoding_code, work_type, standard_output FROM product_standards ps WHERE process_id=?${statusSql}${workTypeSql} AND UPPER(TRIM(product_code))=UPPER(TRIM(?)) ORDER BY id LIMIT 2`,[pid,autoCode]);return candidates.length===1?candidates[0]:null;};const autoCaseVariant=await resolveUniqueAutoCaseVariant(product);if(autoCaseVariant)return autoCaseVariant;if(!allowAutoAlias)return null;const autoProduct=/-AUTO$/i.test(product)?product:`${product}-AUTO`;const autoRows=await findProductRows(pid,autoProduct,workType,lookupOptions);if(autoRows.length===1)return autoRows[0];const exactAuto=pickExactRow(autoRows,autoProduct);if(exactAuto)return exactAuto;return resolveUniqueAutoCaseVariant(autoProduct);}
  async function resolveProduct({processId,productCode,workDate,standardVersionId=null,allowAutoAlias=false,workType=null}) {
    const pid=Number(processId), product=String(productCode||'').trim(), date=normalizeWorkDate(workDate), normalizedWorkType=normalizeWorkType(workType);
    if((pid===60006||pid===30002)&&!product)return{processId:pid,productCode:null,productStandardId:null,standardVersionId:null,machineStandardId:null,standardOutput:0,standardTimeSeconds:null,effectiveFrom:null,effectiveTo:null,source:'NON_PRODUCT_WORK',workDate:date,historicalVersionAvailable:false,nonProductWork:true};
    if(!Number.isInteger(pid)||pid<=0||!product)throw businessError('INVALID_STANDARD_LOOKUP','Thiếu công đoạn hoặc sản phẩm để tra định mức');
    const requestedVersionId=Number(standardVersionId)||null, cacheKey=`${pid}|${product}|${date}|${requestedVersionId||''}|auto=${allowAutoAlias?1:0}|work=${normalizedWorkType||''}`;
    if(cacheResults&&productCache.has(cacheKey))return productCache.get(cacheKey);
    const historicalSnapshotLookup=Boolean(requestedVersionId);
    // An explicitly saved version is authoritative for an existing report. Permit
    // resolving its product row even if the current master row was deactivated;
    // new lookups without a saved version still require an active product.
    let selectedProduct=null;
    let fallbackToProcessProduct=false;
    let batchedHistory=null;
    if(batchExactHistory && [2,3].includes(pid) && !requestedVersionId && !allowAutoAlias && !normalizedWorkType){
      const rows=await query(`SELECT p.*, v.id AS history_id, v.process_id AS history_process_id,
        v.product_code AS history_product_code,v.standard_output AS history_standard_output,
        v.version_no AS history_version_no,v.effective_from AS history_effective_from,
        v.effective_to AS history_effective_to,v.status AS history_status,
        EXISTS(SELECT 1 FROM product_standard_versions hv WHERE hv.process_id=? AND hv.product_code=?) AS history_exists
        FROM (SELECT id AS product_standard_id,product_code,encoding_code,work_type,standard_output
              FROM product_standards ps WHERE process_id=? AND ps.status='active'
              AND BINARY TRIM(product_code)=BINARY TRIM(?) ORDER BY id LIMIT 2) p
        LEFT JOIN product_standard_versions v ON v.process_id=? AND v.product_code=?
          AND v.effective_from<=? AND (v.effective_to IS NULL OR v.effective_to>=?)
        ORDER BY p.product_standard_id,v.effective_from,v.version_no,v.id`,[pid,product,pid,product,pid,product,date,date]);
      const first=rows[0];
      if(first && String(first.product_code)===product && Number(first.product_standard_id)>0
        && rows.every(row=>String(row.product_standard_id)===String(first.product_standard_id)
          && String(row.product_code)===product && [0,1,'0','1'].includes(row.history_exists))){
        const {product_standard_id,product_code,encoding_code,work_type,standard_output}=first;
        selectedProduct={product_standard_id,product_code,encoding_code,work_type,standard_output};
        batchedHistory=rows.filter(row=>row.history_id!=null).map(row=>({id:row.history_id,process_id:row.history_process_id,product_code:row.history_product_code,standard_output:row.history_standard_output,version_no:row.history_version_no,effective_from:row.history_effective_from,effective_to:row.history_effective_to,status:row.history_status,history_witness:0}));
        if(!batchedHistory.length && rows.some(row=>Number(row.history_exists)===1))batchedHistory.push({history_witness:1});
      }
    }

    // For new AUTO reports, resolve the explicit "-AUTO" master row first.
    // Looking up the base code first can incorrectly select a different standard
    // (e.g. C2556=875) even when C2556-AUTO=5000 exists and is the intended rule.
    // Existing reports with a saved version keep their historical snapshot path.
    if(allowAutoAlias && !requestedVersionId && !/-AUTO$/i.test(product)){
      const autoProduct=`${product}-AUTO`;
      selectedProduct=await selectProductRow(pid,autoProduct,date,{allowAutoAlias:false,workType:normalizedWorkType,includeInactive:false});
      if(!selectedProduct && normalizedWorkType && pid!==1){
        selectedProduct=await selectProductRow(pid,autoProduct,date,{allowAutoAlias:false,workType:null,includeInactive:false});
        fallbackToProcessProduct=Boolean(selectedProduct);
      }
    }

    if(!selectedProduct){
      selectedProduct=await selectProductRow(pid,product,date,{allowAutoAlias:allowAutoAlias&&!requestedVersionId,workType:normalizedWorkType,includeInactive:historicalSnapshotLookup});
      if(!selectedProduct && normalizedWorkType && pid!==1){
        selectedProduct=await selectProductRow(pid,product,date,{allowAutoAlias:allowAutoAlias&&!requestedVersionId,workType:null,includeInactive:historicalSnapshotLookup});
        fallbackToProcessProduct=Boolean(selectedProduct);
      }
    }
    // Explicit AUTO product codes must never fall back to the base product.
    if(!selectedProduct&&normalizedWorkType){
      // Distinguish "product has no standard" from "product has standards, but stored under a
      // different work_type". Never fall back to another work type (fail closed).
      const anyTypeRows=await findProductRows(pid,product,null,{includeInactive:historicalSnapshotLookup});
      // Only a stored value that is not a supported Cắt/Lồng spelling (e.g. generic 'GC', NULL)
      // is a configuration mismatch; a real standard of the OTHER type stays a plain not-found.
      const unsupportedRows=anyTypeRows.filter(row=>!['CUT','LONG'].includes(normalizeWorkType(row?.work_type)));
      if(unsupportedRows.length){
        const stored=[...new Set(unsupportedRows.map(row=>String(row?.work_type??'').trim()||'(trống)'))];
        throw businessError('STANDARD_WORK_TYPE_MISMATCH',`Sản phẩm ${product} có định mức nhưng loại công việc lưu trong danh mục (${stored.join(', ')}) không khớp loại ${normalizedWorkType==='CUT'?'Cắt':'Lồng'} của máy; cần quản trị viên cập nhật danh mục định mức`,{process_id:pid,product_code:product,requested_work_type:normalizedWorkType,stored_work_types:stored});
      }
    }
    if(!selectedProduct)throw businessError('HISTORICAL_STANDARD_NOT_FOUND',`Không xác định duy nhất định mức sản phẩm ${product}${normalizedWorkType?` / ${normalizedWorkType}`:''} trong công đoạn`,{process_id:pid,product_code:product,work_type:normalizedWorkType||null});
    const canonicalProduct=String(selectedProduct.product_code||'').trim();
    if (/-AUTO$/i.test(product) && !/-AUTO$/i.test(canonicalProduct)) throw businessError('HISTORICAL_STANDARD_NOT_FOUND',`Không có định mức đúng mã AUTO ${product}`,{process_id:pid,product_code:product});
    const effectiveWorkType=normalizeWorkType(selectedProduct.work_type)||normalizedWorkType||null;
    if(requestedVersionId){const versionRows=await query(`SELECT id,process_id,product_code,standard_output,version_no,effective_from,effective_to,status FROM product_standard_versions WHERE id=? AND process_id=? AND product_code=? LIMIT 1`,[requestedVersionId,pid,canonicalProduct]);if(versionRows.length!==1)throw businessError('HISTORICAL_STANDARD_NOT_FOUND',`Không tìm thấy định mức lịch sử #${requestedVersionId} cho ${canonicalProduct}`);const version=versionRows[0];assertEffectiveOnDate(version,date,`Định mức lịch sử #${requestedVersionId}`);const r={processId:pid,productCode:canonicalProduct,productStandardId:Number(selectedProduct.product_standard_id),standardVersionId:Number(version.id),machineStandardId:null,standardOutput:positiveDecimal(version.standard_output),standardTimeSeconds:null,effectiveFrom:version.effective_from?String(version.effective_from).slice(0,10):null,effectiveTo:version.effective_to?String(version.effective_to).slice(0,10):null,source:fallbackToProcessProduct?'PRODUCT_VERSION_PROCESS_FALLBACK':'PRODUCT_VERSION_SNAPSHOT',workDate:date,historicalVersionAvailable:true,workType:effectiveWorkType};if(cacheResults)productCache.set(cacheKey,r);return r;}
    const warmVersionKey=`${pid}|${canonicalProduct}|${date}`;
    // Read applicable rows and an out-of-range existence witness in one statement.
// The witness is excluded from chooseHistoricalVersion, but distinguishes a
// genuinely legacy product from a gap in its historical effective range.
const warmed=warmVersions.has(warmVersionKey);
const historyRows=batchedHistory!==null?batchedHistory:warmed?warmVersions.get(warmVersionKey):await query(`SELECT id,process_id,product_code,standard_output,version_no,effective_from,effective_to,status, 0 AS history_witness FROM product_standard_versions WHERE process_id=? AND product_code=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) UNION ALL SELECT id,process_id,product_code,standard_output,version_no,effective_from,effective_to,status, 1 AS history_witness FROM (SELECT id,process_id,product_code,standard_output,version_no,effective_from,effective_to,status FROM product_standard_versions WHERE process_id=? AND product_code=? LIMIT 1) AS witness ORDER BY effective_from,version_no,id`,[pid,canonicalProduct,date,date,pid,canonicalProduct]);
const versions=historyRows.filter(row=>Number(row.history_witness||0)===0);
    const version=chooseHistoricalVersion(versions,date,canonicalProduct);
    if(!version){const anyHistoricalVersions=historyRows.length?historyRows:(warmed?await query(`SELECT id FROM product_standard_versions WHERE process_id=? AND product_code=? LIMIT 1`,[pid,canonicalProduct]):[]);if(anyHistoricalVersions.length)throw businessError('HISTORICAL_STANDARD_NOT_FOUND',`Không có phiên bản định mức hiệu lực cho ${canonicalProduct} tại ngày ${date}; không được lấy định mức hiện tại thay cho lịch sử`,{process_id:pid,product_code:canonicalProduct,work_date:date});const out=Number(selectedProduct.standard_output);if(!Number.isFinite(out)||out<=0)throw businessError('HISTORICAL_STANDARD_NOT_FOUND',`Không có định mức lịch sử cho ${canonicalProduct} tại ngày ${date}`,{process_id:pid,product_code:canonicalProduct,work_type:effectiveWorkType,work_date:date});const r={processId:pid,productCode:canonicalProduct,productStandardId:Number(selectedProduct.product_standard_id),standardVersionId:null,machineStandardId:null,standardOutput:out,standardTimeSeconds:null,effectiveFrom:null,effectiveTo:null,source:fallbackToProcessProduct?'LEGACY_PRODUCT_STANDARD_PROCESS_FALLBACK':'LEGACY_PRODUCT_STANDARD',workDate:date,historicalVersionAvailable:false,workType:effectiveWorkType};if(cacheResults)productCache.set(cacheKey,r);return r;}
    const r={processId:pid,productCode:canonicalProduct,productStandardId:Number(selectedProduct.product_standard_id),standardVersionId:Number(version.id),machineStandardId:null,standardOutput:positiveDecimal(version.standard_output),standardTimeSeconds:null,effectiveFrom:String(version.effective_from).slice(0,10),effectiveTo:version.effective_to?String(version.effective_to).slice(0,10):null,source:fallbackToProcessProduct?'PRODUCT_VERSION_PROCESS_FALLBACK':(String(version.status||'').toLowerCase()==='active'?'PRODUCT_VERSION':'PRODUCT_VERSION_HISTORICAL'),workDate:date,historicalVersionAvailable:true,workType:effectiveWorkType};if(cacheResults)productCache.set(cacheKey,r);return r;
  }
  async function resolveStandard({processId,productCode,machineId=null,machineCode=null,workDate,standardVersionId=null,machineStandardId=null,operationMode=null,executionMethod=null,workType=null}) {
    const pid=Number(processId), requestedMachineId=Number(machineId)||null, requestedMachineCode=String(machineCode||'').trim(), requestedVersionId=Number(standardVersionId)||null, requestedMachineStandardId=Number(machineStandardId)||null, requestedProduct=String(productCode||'').trim(), date=normalizeWorkDate(workDate);
    const cacheModeText=String(operationMode||executionMethod||'').trim().toUpperCase();
    const cacheAuto=['AUTO','AUTOMATIC','TỰ ĐỘNG','TU DONG'].includes(cacheModeText)||/AUTO|TỰ\s*ĐỘNG|TU\s*DONG/.test(cacheModeText);
    const cacheKey=`${pid}|${requestedProduct}|${date}|${requestedMachineId||''}|${requestedMachineCode}|v${requestedVersionId||''}|ms${requestedMachineStandardId||''}|mode=${cacheAuto?'AUTO':'NORMAL'}|work=${normalizeWorkType(workType)||''}`;
    if(cacheResults&&standardCache.has(cacheKey))return standardCache.get(cacheKey);
    let machineRows=[];
    // Machine master is the source of truth for Cắt/Lồng (machines.gc_work_type); never the code prefix.
    const machineQuery=(sql,params)=>queryWithOptionalGcWorkType(query,(withType)=>withType?sql.replace('SELECT m.id,m.machine_code,p.process_code','SELECT m.id,m.machine_code,m.gc_work_type,p.process_code'):sql,params);
    if(requestedMachineStandardId&&!requestedMachineId&&!requestedMachineCode)machineRows=await machineQuery(`SELECT m.id,m.machine_code,p.process_code FROM machines m JOIN processes p ON p.id=m.process_id JOIN product_machine_standards pms ON pms.machine_id=m.id WHERE m.process_id=? AND pms.id=? LIMIT 2`,[pid,requestedMachineStandardId]);
    else if((requestedMachineId||requestedMachineCode)&&(warmMachines.has(machineLookupKey(pid,requestedMachineId,requestedMachineCode))||warmMachines.has(machineLookupKey(pid,requestedMachineId,''))||warmMachines.has(machineLookupKey(pid,null,requestedMachineCode))))machineRows=warmMachines.get(warmMachines.has(machineLookupKey(pid,requestedMachineId,requestedMachineCode))?machineLookupKey(pid,requestedMachineId,requestedMachineCode):warmMachines.has(machineLookupKey(pid,requestedMachineId,''))?machineLookupKey(pid,requestedMachineId,''):machineLookupKey(pid,null,requestedMachineCode));
    else if(requestedMachineId||requestedMachineCode)machineRows=await machineQuery(`SELECT m.id,m.machine_code,p.process_code FROM machines m JOIN processes p ON p.id=m.process_id WHERE m.process_id=? AND m.status='active' AND (? IS NULL OR m.id=?) AND (?='' OR UPPER(TRIM(m.machine_code))=UPPER(TRIM(?))) LIMIT 2`,[pid,requestedMachineId,requestedMachineId,requestedMachineCode,requestedMachineCode]);
    if(machineRows.length>1)throw businessError('MACHINE_NOT_FOUND','Máy xác định không duy nhất trong công đoạn');
    if((requestedMachineId||requestedMachineCode||requestedMachineStandardId)&&machineRows.length!==1)throw businessError('MACHINE_NOT_FOUND','Máy không tồn tại hoặc không thuộc công đoạn');
    const machine=machineRows[0]||null, processCode=String(machine?.process_code||'').trim().toUpperCase();
    const modeText=String(operationMode||executionMethod||'').trim().toUpperCase(), isAuto=['AUTO','AUTOMATIC','TỰ ĐỘNG','TU DONG'].includes(modeText)||/AUTO|TỰ\s*ĐỘNG|TU\s*DONG/.test(modeText);
    const inferredGcWorkType=gcWorkTypeLabel(machine?.gc_work_type);
    const isGcProcess=processCode?processCode==='GC':(pid===1&&(Boolean(inferredGcWorkType)||modeText==='MANUAL'||modeText==='MACHINE'));
    const explicitGcWorkType=normalizeWorkType(workType);
    const resolvedWorkType=normalizeRequestedWorkType({processId:pid,processCode,machineWorkType:inferredGcWorkType,workType});
    if(isGcProcess&&inferredGcWorkType&&['CUT','LONG'].includes(explicitGcWorkType)&&explicitGcWorkType!==normalizeWorkType(inferredGcWorkType)){
      throw businessError('GC_WORK_TYPE_MISMATCH',`Loại công việc ${explicitGcWorkType} không khớp với máy ${machine?.machine_code||requestedMachineCode} (${inferredGcWorkType})`,{process_id:pid,machine_code:machine?.machine_code||requestedMachineCode,requested_work_type:explicitGcWorkType,inferred_work_type:normalizeWorkType(inferredGcWorkType)});
    }
    if(isGcProcess&&!resolvedWorkType){
      throw businessError('GC_WORK_TYPE_UNRESOLVED',(machine||requestedMachineCode)?`Máy ${machine?.machine_code||requestedMachineCode} chưa được cấu hình loại gia công (Cắt/Lồng) trong danh mục máy; cần cập nhật danh mục máy trước khi báo cáo`:'Chưa chọn máy hoặc loại công việc Cắt/Lồng',{process_id:pid,machine_code:machine?.machine_code||requestedMachineCode||null,work_type:workType||null});
    }
    if(isGcProcess&&(requestedMachineCode||requestedMachineId||requestedMachineStandardId)&&!inferredGcWorkType){
      throw businessError('GC_WORK_TYPE_UNRESOLVED',`Máy ${machine?.machine_code||requestedMachineCode} chưa được cấu hình loại gia công (Cắt/Lồng) trong danh mục máy; cần cập nhật danh mục máy trước khi báo cáo`,{process_id:pid,machine_code:machine?.machine_code||requestedMachineCode||null,work_type:workType||null});
    }
    // All machine standards in effect on work_date participate in conflict detection.
    // is_active is today's master state, not a historical tie-breaker.
    const standardKey=cacheKey;
    if(machine){const canonicalMachineProduct=requestedProduct;const machineStandardWarmKey=`${pid}|${Number(machine.id)}|${sqlTrim(canonicalMachineProduct)}|${date}`;const rows=warmMachineStandards.has(machineStandardWarmKey)?warmMachineStandards.get(machineStandardWarmKey):await query(`SELECT id,process_id,product_code,machine_id,standard_output,calculated_output_per_hour,standard_time_seconds,effective_from,effective_to,is_active FROM product_machine_standards WHERE process_id=? AND machine_id=? AND BINARY TRIM(product_code)=BINARY TRIM(?) AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?) ORDER BY COALESCE(effective_from,'1000-01-01') DESC,id DESC`,[pid,Number(machine.id),canonicalMachineProduct,date,date]);const usable=rows;if(usable.length>1)throw businessError('STANDARD_EFFECTIVE_RANGE_CONFLICT',`Có nhiều định mức máy cùng hiệu lực cho ${requestedProduct} / ${machine.machine_code}`);if(!usable.length){
      // Legacy worker reports may store mode=MACHINE while the applicable machine standard
      // is named with an explicit -AUTO suffix. Try entered product and its AUTO variant
      // only after the canonical alias lookup found no usable machine standard.
      const fallbackCodes=[...new Set([
        requestedProduct,
        /-AUTO$/i.test(requestedProduct) ? requestedProduct : requestedProduct+'-AUTO'
      ].filter(Boolean))];
      const fallbackWarmKeys=fallbackCodes.map(code=>`${pid}|${Number(machine.id)}|${sqlTrim(code)}|${date}`);
      const fallbackRows=fallbackWarmKeys.every(key=>warmMachineStandards.has(key))
        ? fallbackWarmKeys.flatMap(key=>warmMachineStandards.get(key))
        : await query(`SELECT id,process_id,product_code,machine_id,standard_output,calculated_output_per_hour,standard_time_seconds,effective_from,effective_to,is_active FROM product_machine_standards WHERE process_id=? AND machine_id=? AND UPPER(TRIM(product_code)) IN (${fallbackCodes.map(()=>'?').join(',')}) AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?) ORDER BY COALESCE(effective_from,'1000-01-01') DESC,id DESC`,[pid,Number(machine.id),...fallbackCodes,date,date]);
      const fallbackUsable=fallbackRows;
      if(fallbackUsable.length>1)throw businessError('STANDARD_EFFECTIVE_RANGE_CONFLICT',`Có nhiều định mức máy cùng hiệu lực cho ${requestedProduct} / ${machine.machine_code}`);
      if(fallbackUsable.length===1)rows.push(...fallbackUsable);
    }
    const finalUsable=rows;
    if(finalUsable.length===1){const row=finalUsable[0],out=Number(row.calculated_output_per_hour??row.standard_output);if(Number.isFinite(out)&&out>0){const r={processId:pid,productCode:requestedProduct,productStandardId:null,standardVersionId:null,machineStandardId:Number(row.id),standardOutput:out,standardTimeSeconds:Number(row.standard_time_seconds)>0?Number(row.standard_time_seconds):null,effectiveFrom:row.effective_from?String(row.effective_from).slice(0,10):null,effectiveTo:row.effective_to?String(row.effective_to).slice(0,10):null,source:Number(row.is_active)===1?'MACHINE':'MACHINE_HISTORICAL',workDate:date,historicalVersionAvailable:true,machineId:Number(machine.id),machineCode:machine.machine_code};if(cacheResults)standardCache.set(standardKey,r);return r;}}}
    const processAutoEligible=pid===1&&(isAuto||['AUTO','AUTOMATIC'].includes(String(workType||'').trim().toUpperCase()));
    const product=await resolveProduct({processId:pid,productCode:requestedProduct,workDate:date,standardVersionId:requestedVersionId,allowAutoAlias:processAutoEligible,workType:resolvedWorkType});
    const resolvedSource=product.nonProductWork?product.source:(machine?`${product.source}_MACHINE_FALLBACK`:`${product.source}_PROCESS_FALLBACK`);const resolved={...product,machineId:machine?Number(machine.id):null,machineCode:machine?machine.machine_code:null,machineStandardId:null,source:resolvedSource};if(cacheResults)standardCache.set(standardKey,resolved);return resolved;
  }
  // Batch the per-machine-line lookups (machine master and machine standards) of one report
  // into focused statements. resolveStandard() then reads them from memory; any key not warmed up still
  // falls back to its original per-line query, so results are identical, only the round trips change.
  async function warmUp({processId,workDate,items=[],machineRows=null}){
    const pid=Number(processId), date=normalizeWorkDate(workDate);
    const list=(items||[]).map((item)=>({machineId:Number(item?.machineId)||null,machineCode:String(item?.machineCode||'').trim(),productCode:String(item?.productCode||'').trim()}));
    if(!Number.isInteger(pid)||pid<=0||!list.length)return;
    // Always start from empty lookup maps: the resolver may be a long-lived singleton, and a key warmed by an
    // earlier request must never be served again. A concurrent warmUp only makes lookups fall back to SQL.
    warmMachines.clear();warmMachineStandards.clear();warmStandards.clear();warmVersions.clear();
    const machineIds=[...new Set(list.map(i=>i.machineId).filter(Boolean))];
    const machineCodes=[...new Set(list.map(i=>i.machineCode.toUpperCase()).filter(Boolean))];
    const machineById=new Map();
    if(machineIds.length||machineCodes.length){
      const conditions=[],params=[pid];
      if(machineIds.length){conditions.push(`m.id IN (${machineIds.map(()=>'?').join(',')})`);params.push(...machineIds);}
      if(machineCodes.length){conditions.push(`UPPER(TRIM(m.machine_code)) IN (${machineCodes.map(()=>'?').join(',')})`);params.push(...machineCodes);}
      // `machineRows`: the caller already loaded the active machines of this process in this same request (same
      // columns, same status filter), so the lookup below is skipped.
      const rows=Array.isArray(machineRows)?machineRows:await queryWithOptionalGcWorkType(query,(withType)=>{const base=`SELECT m.id,m.machine_code,p.process_code FROM machines m JOIN processes p ON p.id=m.process_id WHERE m.process_id=? AND m.status='active' AND (${conditions.join(' OR ')})`;return withType?base.replace('SELECT m.id,m.machine_code,p.process_code','SELECT m.id,m.machine_code,m.gc_work_type,p.process_code'):base;},params);
      for(const item of list){
        if(!item.machineId&&!item.machineCode)continue;
        const matched=(rows||[]).filter(row=>(!item.machineId||Number(row.id)===item.machineId)&&(!item.machineCode||String(row.machine_code||'').trim().toUpperCase()===item.machineCode.toUpperCase())).slice(0,2);
        warmMachines.set(machineLookupKey(pid,item.machineId,item.machineCode),matched);
        if(item.machineId)warmMachines.set(machineLookupKey(pid,item.machineId,''),matched);
        if(item.machineCode)warmMachines.set(machineLookupKey(pid,null,item.machineCode),matched);
        if(matched.length===1)machineById.set(`${item.machineId||''}|${item.machineCode}`,matched[0]);
      }
    }
    const products=[...new Set(list.map(i=>sqlTrim(i.productCode)).filter(Boolean))];
    // Product standards + effective versions of every exact product code in the report.
    // Alias mappings are no longer consulted; unmatched encoding/case variants fall back to SQL.
    const stdProducts=products;
    if(stdProducts.length){
      const holders=stdProducts.map(()=>'?').join(',');
      const stdRows=await query(`SELECT id AS product_standard_id, product_code, encoding_code, work_type, standard_output, status FROM product_standards ps WHERE process_id=? AND TRIM(product_code) IN (${holders})`,[pid,...stdProducts]);
      for(const code of stdProducts)warmStandards.set(`${pid}|${code}`,(stdRows||[]).filter(row=>sqlTrim(row.product_code)===code));
      const verRows=await query(`SELECT id,process_id,product_code,standard_output,version_no,effective_from,effective_to,status FROM product_standard_versions WHERE process_id=? AND TRIM(product_code) IN (${holders}) AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) ORDER BY effective_from,version_no,id`,[pid,...stdProducts,date,date]);
      for(const code of stdProducts){
        const near=(verRows||[]).filter(row=>sqlTrim(row.product_code).toLowerCase()===code.toLowerCase());
        // a case/padding variant could match the per-line `product_code=?` differently: leave such products to SQL
        if(near.every(row=>String(row.product_code)===code))warmVersions.set(`${pid}|${code}|${date}`,near);
      }
    }
    const msPairs=[];
    for(const item of list){
      const machine=machineById.get(`${item.machineId||''}|${item.machineCode}`);
      if(!machine||!item.productCode)continue;
      const fallback=[item.productCode, /-AUTO$/i.test(item.productCode)?item.productCode:(item.productCode+'-AUTO')];
      msPairs.push({machineId:Number(machine.id),products:[...new Set(fallback.map(sqlTrim).filter(Boolean))]});
    }
    if(msPairs.length){
      const ids=[...new Set(msPairs.map(p=>p.machineId))],prods=[...new Set(msPairs.flatMap(p=>p.products))];
      const rows=await query(`SELECT id,process_id,product_code,machine_id,standard_output,calculated_output_per_hour,standard_time_seconds,effective_from,effective_to,is_active FROM product_machine_standards WHERE process_id=? AND machine_id IN (${ids.map(()=>'?').join(',')}) AND TRIM(product_code) IN (${prods.map(()=>'?').join(',')}) AND (effective_from IS NULL OR effective_from<=?) AND (effective_to IS NULL OR effective_to>=?) ORDER BY COALESCE(effective_from,'1000-01-01') DESC,id DESC`,[pid,...ids,...prods,date,date]);
      for(const pair of msPairs){
        for(const product of pair.products){
          warmMachineStandards.set(`${pid}|${pair.machineId}|${sqlTrim(product)}|${date}`,(rows||[]).filter(row=>Number(row.machine_id)===pair.machineId&&sqlTrim(row.product_code)===sqlTrim(product)));
        }
      }
    }
  }
  async function validateProductVersionRange({processId,productCode,effectiveFrom,effectiveTo=null,excludeVersionId=null}){const from=normalizeWorkDate(effectiveFrom),to=effectiveTo?normalizeWorkDate(effectiveTo):null;if(to&&to<from)throw businessError('INVALID_STANDARD_EFFECTIVE_RANGE','Ngày kết thúc định mức phải từ ngày bắt đầu trở đi');const rows=await query(`SELECT id FROM product_standard_versions WHERE process_id=? AND product_code=? AND status='active' AND (? IS NULL OR id<>?) AND effective_from<=COALESCE(?, '9999-12-31') AND (effective_to IS NULL OR effective_to>=?) LIMIT 2`,[Number(processId),String(productCode||'').trim(),excludeVersionId?Number(excludeVersionId):null,excludeVersionId?Number(excludeVersionId):null,to,from]);if(rows.length)throw businessError('STANDARD_EFFECTIVE_RANGE_CONFLICT','Khoảng hiệu lực định mức bị chồng lấn',{conflicting_version_ids:rows.map(r=>Number(r.id))});return true;}
  return {resolveProduct,resolveStandard,validateProductVersionRange,warmUp};
}
// Shared runtime calls must not retain resolved standards across requests.
// Explicit request-scoped resolvers keep their existing memoization.
const runtimeResolver=createStandardResolver({cacheResults:false});
// A manual product lookup performs consecutive non-locking reads. Reuse a
// single lease only for that lookup, without BEGIN, session changes, or a
// cross-request cache. Cloudflare HTTP retains its existing query lifecycle.
async function resolveManualStandardWithLease(input, pool, {batchExactHistory=false}={}) {
  const connection=await pool.getConnection();
  try {
    const resolver=createStandardResolver({cacheResults:false,batchExactHistory,query:async(sql,params)=>{
      const [rows]=await connection.query(sql,params);
      return rows;
    }});
    return await resolver.resolveStandard(input);
  } finally {
    await connection.release();
  }
}
function resolveRuntimeStandard(input) {
  const manual=String(input?.operationMode||input?.executionMethod||'').trim().toUpperCase()==='MANUAL';
  const productOnly=manual&&Number(input?.processId)>0&&!input?.machineId&&!String(input?.machineCode||'').trim()&&!input?.machineStandardId;
  if(!productOnly||process.env.KTC_CLOUDFLARE_WORKER==='true'||globalThis.__KTC_CLOUDFLARE_WORKER)return runtimeResolver.resolveStandard(input);
  const pool=require('../config/db').promise();
  return resolveManualStandardWithLease(input,pool,{batchExactHistory:true});
}
module.exports={...runtimeResolver,resolveStandard:(input)=>require('../utils/submitProfiler').measure('standard_resolution',()=>resolveRuntimeStandard(input)),resolveManualStandardWithLease,createStandardResolver,assertStandardSnapshotConsistency,normalizeWorkDate,businessError};