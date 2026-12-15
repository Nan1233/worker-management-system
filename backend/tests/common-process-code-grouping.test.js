'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {groupReportsByProcessSheet}=require('../services/commonProcessExcelGrouping');
test('canonical process codes route reports independently of display names',()=>{
 const expected={GC:'Cắt lồng',MAI:'TT Mài',DO:'TT Đo',K1:'TT Kiểm 1',K2:'TT Kiểm 2',CAN:'CÁN',EP:'EP',XLBV:'XLBV'};
 const rows=Object.keys(expected).map(process_code=>({process_code,process_name:'Synthetic display label'}));
 const grouped=groupReportsByProcessSheet(rows);
 for(const row of rows)assert.deepEqual(grouped.get(expected[row.process_code]),[row]);
});
test('SX3 and unknown labels keep existing fallback without mixing canonical processes',()=>{
 const rows=[{process_code:'SX3',process_name:'Sản xuất 3'},{process_code:'UNKNOWN',process_name:'Other'}];
 const g=groupReportsByProcessSheet(rows);
 assert.deepEqual(g.get('Sản xuất 3'),[rows[0]]);
 assert.deepEqual(g.get('Other'),[rows[1]]);
});
