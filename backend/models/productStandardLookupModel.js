const { normalizeWorkType } = require('../domain/standardResolutionPolicy');

function storedWorkTypeSql(normalizedWorkType){
  // product_standards.work_type is stored with mixed spellings (seeded 'LONG' by
  // migration 051; 'Cắt'/'Lồng' elsewhere). Match only the spellings normalizeWorkType()
  // already treats as Cắt/Lồng. A generic 'GC', NULL or unknown value never matches a
  // specific Cắt/Lồng lookup: that mismatch is reported explicitly instead of guessed.
  if(normalizedWorkType==='LONG')return ` AND UPPER(TRIM(ps.work_type)) IN ('LỒNG','LONG')`;
  if(normalizedWorkType==='CUT')return ` AND UPPER(TRIM(ps.work_type)) IN ('CẮT','CAT','CUT')`;
  return '';
}

function createProductStandardLookup({query, warmStandards, sqlTrim}) {
  async function findProductRows(pid,product,workType=null,{includeInactive=false}={}){
    const normalizedWorkType=normalizeWorkType(workType);
    const workTypeSql=storedWorkTypeSql(normalizedWorkType);
    const statusSql=includeInactive?'':` AND ps.status='active'`;
    const fields=`SELECT id AS product_standard_id, product_code, encoding_code, work_type, standard_output, exclude_kqd_from_tt FROM product_standards ps WHERE process_id=?${statusSql}${workTypeSql}`;
    // Resolve identifiers in strict priority order. Combining product_code and
    // encoding_code in one OR query can return different standards when one
    // product's code equals another product's encoding code. Exact product_code
    // wins; encoding_code is only a fallback when no exact code exists.
    // Keep case-sensitive matching to avoid C1080/c1080 collisions.
    const warmedExact=warmStandards.get(`${pid}|${sqlTrim(product)}`);
    if(warmedExact){
      // Same filters as the SQL below (status, stored work type spellings, ORDER BY id LIMIT 2), applied in memory to the
      // rows warmUp() loaded for the whole report. An empty result is never trusted: it falls through to the SQL path.
      const allowedTypes=normalizedWorkType==='LONG'?['LỒNG','LONG']:normalizedWorkType==='CUT'?['CẮT','CAT','CUT']:null;
      const pick=warmedExact
        .filter(row=>(includeInactive||row.status==='active')&&(!allowedTypes||allowedTypes.includes(sqlTrim(row.work_type).toUpperCase())))
        .sort((x,y)=>Number(x.product_standard_id)-Number(y.product_standard_id)).slice(0,2)
        .map(({status,...rest})=>rest);
      if(pick.length)return pick;
    }
    const exactCodeRows=await query(`${fields} AND BINARY TRIM(product_code)=BINARY TRIM(?) ORDER BY id LIMIT 2`,[pid,product]);
    if(exactCodeRows.length)return exactCodeRows;
    const encodingRows=await query(`${fields} AND BINARY TRIM(encoding_code)=BINARY TRIM(?) ORDER BY id LIMIT 2`,[pid,product]);
    if(encodingRows.length)return encodingRows;
    // Alias mappings were retired: resolve only by product_code, then encoding_code,
    // followed by a case-insensitive product_code fallback.
    return query(`${fields} AND UPPER(TRIM(product_code))=UPPER(TRIM(?)) ORDER BY id LIMIT 2`,[pid,product]);
  }
  return findProductRows;
}

module.exports = { storedWorkTypeSql, createProductStandardLookup };
