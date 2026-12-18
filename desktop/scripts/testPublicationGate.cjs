'use strict';
const { resolvePublication } = require('./publicationConfig.cjs');
function validateTestPublication(env = process.env) {
  if (env.GITHUB_REF !== 'refs/heads/test' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
      || env.GITHUB_REPOSITORY?.toLowerCase() !== 'nan1233/worker-management-system') {
    throw new Error('Invalid TEST publication source');
  }
  const config = resolvePublication('test', env, 'beta');
  if (!env.GH_TOKEN || !env.GH_TOKEN.trim()) throw new Error('Missing TEST distribution credential');
  return config.extraMetadata.ktcDistributionFeeds.test;
}
if (require.main === module) {
  try { validateTestPublication(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { validateTestPublication };
