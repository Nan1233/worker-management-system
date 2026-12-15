'use strict';
// Offline reducer for GitHub Actions REST workflow-run and jobs metadata.
// Never derive workflow duration from individual test steps or log timestamps.
const fs=require('node:fs');
function measure(run,jobs){
 if(run.status!=='completed'||!Array.isArray(jobs)||!jobs.length||jobs.some(j=>j.status!=='completed'))throw Error('Completed workflow and job metadata required');
 const parse=v=>{const n=Date.parse(v);if(!Number.isFinite(n))throw Error('Missing timestamp');return n;};
 const created=parse(run.created_at),started=parse(run.run_started_at),finished=parse(run.updated_at);
 const first=Math.min(...jobs.map(j=>parse(j.started_at))),last=Math.max(...jobs.map(j=>parse(j.completed_at)));
 if(!(created<=started&&started<=first&&first<=last&&last<=finished))throw Error('Inconsistent timing boundaries');
 return {sha:run.head_sha,runId:run.id,conclusion:run.conclusion,createdAt:run.created_at,runStartedAt:run.run_started_at,runUpdatedAt:run.updated_at,workflowEndToEndMs:finished-started,includingQueueMs:finished-created,jobSpanMs:last-first,queueMs:started-created};
}
if(require.main===module){const [r,j]=process.argv.slice(2);const run=JSON.parse(fs.readFileSync(r,'utf8')),jobs=JSON.parse(fs.readFileSync(j,'utf8'));console.log(JSON.stringify(measure(run,jobs.jobs||jobs),null,2));}
module.exports={measure};
