'use strict';
const { identity, replayStoreConfig, ERROR_CODES } = require('../services/excelProxyIsolationContract');
const fail = () => Object.assign(new Error('RENDER_TEST_EXCEL_IDENTITY_INVALID'), { code:'RENDER_TEST_EXCEL_IDENTITY_INVALID' });
function validateRenderTestExcelRuntime(env = process.env) {
 if (env.KTC_RENDER_EXCEL_TEST_SERVICE !== 'true') return { enabled:false };
 if (env.KTC_ENVIRONMENT !== 'test' || env.NODE_ENV !== 'test' ||
     env.KTC_CLOUDFLARE_WORKER === 'true' || env.DB_NAME !== 'worker_management_test' ||
     env.KTC_EXCEL_PROXY_ENABLED !== 'true') throw fail();
 identity(env);
 const hostname=String(env.KTC_EXCEL_TEST_RENDER_HOST||'').trim().toLowerCase();
 if (!hostname || !hostname.endsWith('.onrender.com') ||
     hostname === 'worker-management-system-2-5jqv.onrender.com' ||
     hostname !== String(env.RENDER_EXTERNAL_HOSTNAME||'').trim().toLowerCase() ||
     hostname !== String(env.KTC_EXCEL_RENDER_ALLOWED_HOST||'').trim().toLowerCase() ||
     hostname === String(env.KTC_EXCEL_MAIN_RENDER_HOST||'').trim().toLowerCase()) throw fail();
 if (String(env.JWT_SECRET||'').length<32 ||
     String(env.KTC_EXCEL_PROXY_SHARED_SECRET||'').length<32 ||
     String(env.DB_PASSWORD||'').length<1) throw fail();
 replayStoreConfig(env);
 for (const key of ['KTC_RUN_MASTER_DATA_BOOTSTRAP','KTC_RUN_BUILD_DB_MIGRATIONS','KTC_RUN_KQD_REPAIR','KTC_TEST_SEED_ENABLED','KTC_TEST_STARTUP_MIGRATION'])
   if (String(env[key]||'false').toLowerCase()!=='false') throw fail();
 return {enabled:true,environment:'test'};
}
module.exports={validateRenderTestExcelRuntime};
