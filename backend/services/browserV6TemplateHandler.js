'use strict';
const TEMPLATE_BY_PROCESS = Object.freeze({
 GC:'Workbook1.xlsx', MAI:'Workbook1.xlsx', DO:'Workbook1.xlsx',
 CAN:'Workbook1.xlsx', EP:'Workbook1.xlsx', XLBV:'Workbook1.xlsx',
 K1:'03_MAU_KIEM_1.xlsx', K2:'04_MAU_KIEM_2.xlsx',
 SX3:'Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx',
 CVK:'Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx'
});
function createBrowserV6TemplateHandler({query,assertAccess,readTemplate}) {
 return async (req,res,next)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  try {
   if(!req.user) return res.status(401).json({success:false,code:'AUTH_REQUIRED'});
   const {processId:id,name}=req.body||{};
   if(!Number.isSafeInteger(id)||id<=0||typeof name!=='string'||!Object.values(TEMPLATE_BY_PROCESS).includes(name))
    return res.status(400).json({success:false,code:'INVALID_TEMPLATE_REQUEST'});
   await assertAccess(req.user,id,{action:'REPORT_EXPORT_PROCESS'});
   const rows=await query('SELECT id, process_code FROM processes WHERE id = ?',[id]);
   const code=String(rows[0]?.process_code||'').trim().toUpperCase();
   if(rows.length!==1||Number(rows[0].id)!==id||!Object.hasOwn(TEMPLATE_BY_PROCESS,code)||TEMPLATE_BY_PROCESS[code]!==name)
    return res.status(403).json({success:false,code:'TEMPLATE_SCOPE_FORBIDDEN'});
   const matches=await query('SELECT id FROM processes WHERE UPPER(TRIM(process_code)) = ?',[code]);
   if(matches.length!==1||Number(matches[0].id)!==id) return res.status(409).json({success:false,code:'EXPORT_PROCESS_IDENTITY_MISMATCH'});
   const bytes=await readTemplate(name);
   if(!bytes?.byteLength) return res.status(503).json({success:false,code:'PRIVATE_TEMPLATE_UNAVAILABLE'});
   const buffer=Buffer.from(bytes);
   if(buffer.length<4||buffer.readUInt32LE(0)!==0x04034b50) return res.status(503).json({success:false,code:'PRIVATE_TEMPLATE_INVALID'});
   res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
   res.setHeader('Content-Disposition','attachment; filename="'+name+'"');
   return res.status(200).send(buffer);
  }catch(error){return next(error);}
 };
}
module.exports={createBrowserV6TemplateHandler,TEMPLATE_BY_PROCESS};
