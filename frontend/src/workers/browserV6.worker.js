import { Buffer } from 'buffer';
globalThis.global = globalThis;
globalThis.Buffer = Buffer;
const allowed = new Set(['Workbook1.xlsx','03_MAU_KIEM_1.xlsx','04_MAU_KIEM_2.xlsx','Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx']);
self.onmessage = async ({data}) => {
  const {id,payload,templates} = data;
  try {
    const code = payload?.selectedProcessCodes?.[0];
    if (payload?.dataSource !== 'tidb.production_reports.approved' || payload?.partialProcessData !== true ||
        !Array.isArray(payload.selectedProcessCodes) || payload.selectedProcessCodes.length !== 1 ||
        !['CAN','EP','XLBV','GC','MAI','DO','K1','K2','SX3','CVK'].includes(code) ||
        Object.keys(payload.processes || {}).length !== 1 || !payload.processes[code]) throw new Error('Scoped approved payload required');
    const reports = payload.processes[code].reports;
    if (!Array.isArray(reports) || reports.some(report => !report ||
        String(report.status || '').trim().toLowerCase() !== 'approved')) throw new Error('Unapproved workbook report');
    // Bound browser memory before loading ExcelJS and expanding XLSX templates.
    if (reports.length > 20000 || !templates || typeof templates !== 'object' ||
        Object.keys(templates).length !== 1 ||
        Object.values(templates).some(bytes => !(bytes instanceof ArrayBuffer) || bytes.byteLength > 20 * 1024 * 1024))
      throw new Error('Excel export exceeds browser resource limits');
    const { default: builder } = await import('../../../desktop/electron/excelExportContractPatch.v6.cjs');
    const result = await builder.buildWorkerSplit({date:payload.yearMonth+'-01',payload,templateProvider:{async read(name){
      if (!allowed.has(name) || !Object.hasOwn(templates,name) || !templates[name]?.byteLength) throw new Error('Missing private template');
      return Buffer.from(templates[name]);
    }}});
    const workbook=result.processes?.[0];
    if(result.summary !== null || result.processes?.length !== 1 || result.expectedFileCount !== 1 || workbook?.processCode !== code || !workbook.buffer?.byteLength) throw new Error('Invalid workbook identity');
    const bytes=Uint8Array.from(workbook.buffer).buffer;
    self.postMessage({id,ok:true,fileName:workbook.fileName,bytes},[bytes]);
  } catch(error) {self.postMessage({id,ok:false,error:String(error?.message || error)});}
};
