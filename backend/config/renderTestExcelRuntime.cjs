'use strict';
const { identity, replayStoreConfig } = require('../services/excelProxyIsolationContract');
const fail = () => Object.assign(new Error('RENDER_TEST_EXCEL_IDENTITY_INVALID'), { code:'RENDER_TEST_EXCEL_IDENTITY_INVALID' });
function validateRenderTestExcelRuntime(env = process.env) {
 if (env.KTC_RENDER_EXCEL_TEST_SERVICE !== 'true') throw fail();
 if (env.KTC_ENVIRONMENT !== 'test' || env.NODE_ENV !== 'test' ||
     env.KTC_CLOUDFLARE_WORKER === 'true' || env.DB_NAME !== 'worker_management_test' ||
     env.KTC_EXCEL_PROXY_ENABLED !== 'true') throw fail();
 // Render TEST uses split TiDB bindings exclusively; reject URL overrides that may
 // take precedence over DB_HOST/DB_USER/DB_NAME in the database driver.
 if (['TIDB_DATABASE_URL','TIDB_URL','DATABASE_URL','DB_URL'].some(key => String(env[key]||'').trim())) throw fail();
 try { identity(env); } catch { throw fail(); }
 const hostname=String(env.KTC_EXCEL_TEST_RENDER_HOST||'').trim().toLowerCase();
 if (!hostname || !hostname.endsWith('.onrender.com') ||
     hostname === 'worker-management-system-2-5jqv.onrender.com' ||
     hostname !== String(env.RENDER_EXTERNAL_HOSTNAME||'').trim().toLowerCase() ||
     hostname !== String(env.KTC_EXCEL_RENDER_ALLOWED_HOST||'').trim().toLowerCase() ||
     hostname === String(env.KTC_EXCEL_MAIN_RENDER_HOST||'').trim().toLowerCase()) throw fail();
 if (String(env.JWT_SECRET||'').length<32 ||
     String(env.KTC_EXCEL_PROXY_SHARED_SECRET||'').length<32 ||
     String(env.DB_PASSWORD||'').length<1 ||
     !String(env.DB_HOST||'').trim() || !String(env.DB_USER||'').trim() ||
     !String(env.RENDER_SERVICE_ID||'').trim() ||
     !String(env.KTC_RENDER_EXCEL_TEST_SERVICE_ID||'').trim() ||
     env.RENDER_SERVICE_ID !== env.KTC_RENDER_EXCEL_TEST_SERVICE_ID) throw fail();
 try { replayStoreConfig(env); } catch { throw fail(); }
 for (const key of ['KTC_RUN_MASTER_DATA_BOOTSTRAP','KTC_RUN_BUILD_DB_MIGRATIONS','KTC_RUN_KQD_REPAIR','KTC_TEST_SEED_ENABLED','KTC_TEST_STARTUP_MIGRATION'])
   if (String(env[key]||'false').toLowerCase()!=='false') throw fail();
 return {enabled:true,environment:'test'};
}
module.exports={validateRenderTestExcelRuntime};
