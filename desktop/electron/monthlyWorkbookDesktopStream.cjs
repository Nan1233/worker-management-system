'use strict';
async function buildStreamingSummary({ExcelJS,date,payload,yearMonth,addCover,addSummary,addReconciliationSheet,summaryWorkbookFileName}) {
    const { PassThrough } = require('node:stream');
    const stream = new PassThrough();
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ ...require('./excelZipOptions.cjs').streamingZipOptions(), stream, useStyles: true, useSharedStrings: false, creator: 'KTC Production Control' });
    addCover(writer, yearMonth, payload.diagnostics).commit();
    addSummary(writer, payload, yearMonth).commit();
    addReconciliationSheet(writer, payload, { streaming: true }).commit();
    await writer.commit();
    return { buffer: Buffer.concat(chunks), fileName: summaryWorkbookFileName(date, payload), formulaReplacementCount: 0 };
}
module.exports={buildStreamingSummary};
