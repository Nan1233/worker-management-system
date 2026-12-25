const db=require("../config/db");
const { assertActorProcessAccess }=require("../services/processAuthorizationService");

// Worker UI may request master data by process_code (e.g. ?process_code=DO)
// or process_id. Resolve the code to the canonical DB ID before enforcing scope.
const processAccess=async(req,res,next)=>{
  try {
    let processId=Number(req.query.process_id);
    if (req.query.process_code !== undefined || !Number.isInteger(processId) || processId <= 0) {
      const processCode=String(req.query.process_code || "").trim().toUpperCase();
      if (!/^[A-Z0-9_-]{1,20}$/.test(processCode)) {
        return res.status(400).json({success:false,code:"PROCESS_ID_REQUIRED",message:"Cần process_id hoặc process_code hợp lệ"});
      }
      const [rows]=await db.promise().query(
        "SELECT id FROM processes WHERE UPPER(TRIM(process_code))=? AND status IN ('active','enabled','1') ORDER BY id LIMIT 1",
        [processCode]
      );
      const codeId=Number(rows?.[0]?.id);
      if (req.query.process_id !== undefined && processId !== codeId) {
        return res.status(400).json({success:false,code:"PROCESS_ID_CODE_MISMATCH",message:"process_id và process_code không khớp"});
      }
      processId=codeId;
    }
    if (!Number.isInteger(processId) || processId <= 0) {
      return res.status(400).json({success:false,code:"PROCESS_NOT_FOUND",message:"Không tìm thấy công đoạn"});
    }
    req.resolvedProcessId=processId;
    await assertActorProcessAccess(req.user,processId);
    return next();
  } catch(error) {
    return next(error);
  }
};

module.exports=processAccess;
