'use strict';
// Transport-independent page collector. Not wired to the legacy endpoint.
// Snapshot IDs must be issued and enforced by the future server endpoint.
async function collectReportPages({fetchPage, snapshotId, processCode, yearMonth, expectedCount, pageSize=500, maxReports=50000}) {
  if(typeof fetchPage!=='function'||typeof snapshotId!=='string'||!snapshotId||typeof processCode!=='string'||!/^\d{4}-\d{2}$/.test(yearMonth)||!Number.isSafeInteger(expectedCount)||expectedCount<0||!Number.isSafeInteger(maxReports)||maxReports<1||expectedCount>maxReports||!Number.isInteger(pageSize)||pageSize<1||pageSize>500) throw Error('Invalid export page contract');
  const reports=[];
  let cursor=0;
  for(let n=0;n<=Math.ceil(expectedCount/pageSize);n++){
    const page=await fetchPage({snapshotId,processCode,yearMonth,afterId:cursor,limit:pageSize});
    if(page?.snapshotId!==snapshotId||page.processCode!==processCode||page.yearMonth!==yearMonth||page.totalCount!==expectedCount||!Array.isArray(page.reports)||page.reports.length>pageSize||typeof page.hasMore!=='boolean')throw Error('Invalid or changed export page');
    for(const report of page.reports){
      const id=Number(report?.id);
      if(!Number.isSafeInteger(id)||id<=cursor||String(report.process_code||'').trim().toUpperCase()!==processCode||String(report.work_date||'').slice(0,7)!==yearMonth||report.status!=='approved')throw Error('Invalid, duplicate or out-of-scope export report');
      cursor=id;
      reports.push(report);
      if(reports.length>expectedCount)throw Error('Export count mismatch');
    }
    if(!page.hasMore){
      if(reports.length!==expectedCount||page.nextCursor!==null)throw Error('Incomplete export pages');
      return reports;
    }
    if(page.reports.length!==pageSize||page.nextCursor!==cursor||reports.length>=expectedCount)throw Error('Invalid export cursor');
  }
  throw Error('Export page limit exceeded');
}
module.exports={collectReportPages};
