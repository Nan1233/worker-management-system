'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
let cachedTemplatePath = '';
let cachedTemplateBuffer = null;
function templateCandidates(appPath, TEMPLATE_NAME) {
  const candidates = [
    path.resolve(appPath || process.cwd(), '..', 'backend', 'templates', TEMPLATE_NAME),
    path.resolve(appPath || process.cwd(), 'backend', 'templates', TEMPLATE_NAME),
    path.resolve(__dirname, '..', '..', 'backend', 'templates', TEMPLATE_NAME),
    path.resolve(process.cwd(), 'backend', 'templates', TEMPLATE_NAME)
  ];
  if (process.resourcesPath) candidates.unshift(path.join(process.resourcesPath, 'templates', TEMPLATE_NAME));
  return [...new Set(candidates)];
}
async function resolveTemplatePath(appPath, TEMPLATE_NAME) {
  for (const candidate of templateCandidates(appPath, TEMPLATE_NAME)) {
    try { await fs.access(candidate); return candidate; } catch (_) {}
  }
  throw Object.assign(new Error(`Không tìm thấy template ${TEMPLATE_NAME}`), { code: 'KTC_WORKER_TEMPLATE_MISSING' });
}
async function readDesktopWorkerTemplate(appPath, TEMPLATE_NAME) {
  const templatePath = await resolveTemplatePath(appPath, TEMPLATE_NAME);
  if (cachedTemplateBuffer && cachedTemplatePath === templatePath) return { templatePath, buffer: cachedTemplateBuffer };
  cachedTemplatePath = templatePath;
  cachedTemplateBuffer = await fs.readFile(templatePath);
  return { templatePath, buffer: cachedTemplateBuffer };
}
module.exports = { readDesktopWorkerTemplate };
