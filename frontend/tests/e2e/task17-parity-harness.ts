import { expect } from '@playwright/test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const mysql = require('../../../backend/node_modules/mysql2/promise');
const { validateTarget, verifyIdentity } = require('../../../backend/tests/integration/disposableGuard.cjs');
const { databaseAuditBarrier } = require('../../../backend/tests/integration/auditBarrier.cjs');
const ExcelJS = require('../../../desktop/node_modules/exceljs');
const { buildProcessWorkbookLocal } = require('../../../desktop/electron/monthlyWorkbookLocal.cjs');


export { mysql, validateTarget, verifyIdentity, databaseAuditBarrier, ExcelJS, buildProcessWorkbookLocal };
export const json=(v:any)=>typeof v==='string'?JSON.parse(v):v;
export const fields=(row:any,keys:string[])=>keys.map(key=>{expect(row[key],key).not.toBeNull();expect(row[key],key).not.toBeUndefined();return Number(row[key]);});
export const value=(cell:any)=>cell.type===ExcelJS.ValueType.Formula?cell.result:cell.value;
export async function readApprovedGraph(db:any,id:number){
 const [[parent]]=await db.query('SELECT * FROM production_reports WHERE id=?',[id]);
 const [lines]=await db.query('SELECT * FROM production_report_machine_lines WHERE report_id=? ORDER BY id',[id]);
 const [versions]=await db.query("SELECT * FROM report_versions WHERE report_type='approved' AND report_id=? ORDER BY version_no",[id]);
 const [snapshots]=await db.query('SELECT * FROM production_report_snapshots WHERE report_id=? ORDER BY id',[id]);
 const [deductions]=await db.query('SELECT * FROM production_report_deductions WHERE report_id=? ORDER BY id',[id]);
 const [defects]=await db.query('SELECT * FROM production_report_defects WHERE report_id=? ORDER BY id',[id]);
 return {parent,lines,versions,snapshots,deductions,defects};
}
