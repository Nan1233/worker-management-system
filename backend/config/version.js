const pkg = require('../package.json');

const configuredSchemaVersion = Number(process.env.KTC_SCHEMA_VERSION || 26);
if (!Number.isSafeInteger(configuredSchemaVersion) || configuredSchemaVersion < 1) {
  throw Object.assign(new Error('KTC_SCHEMA_VERSION không hợp lệ'), { code: 'ENVIRONMENT_VALIDATION_FAILED' });
}

module.exports = Object.freeze({
  // The package version is the source of truth for the deployed build.
  // Do not let a stale Render environment variable hide which source is running.
  backendVersion: pkg.version || process.env.BACKEND_VERSION || '1.5.0',
  commitSha: process.env.RENDER_GIT_COMMIT || process.env.COMMIT_SHA || 'local',
  apiVersion: process.env.API_VERSION || '1',
  schemaVersion: configuredSchemaVersion,
  schemaContractVersion: configuredSchemaVersion,
});
