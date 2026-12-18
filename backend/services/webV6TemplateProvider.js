'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

const ALLOWED = new Set([
  'Workbook1.xlsx',
  '03_MAU_KIEM_1.xlsx',
  '04_MAU_KIEM_2.xlsx',
  'Mau_Bao_Cao_Cong_Nhan_DB_day_du_chi_tiet_STT_FIX.xlsx'
]);

// The root must be a trusted, deployment-owned directory, not a public
// static directory or a location writable by request handlers.
function createWebV6TemplateProvider(templateRoot = process.env.KTC_V6_TEMPLATE_ROOT) {
  if (typeof templateRoot !== 'string' || !path.isAbsolute(templateRoot)) {
    throw new Error('An absolute private V6 template root is required');
  }
  return Object.freeze({
    async read(name) {
      if (typeof name !== 'string' || !ALLOWED.has(name)) {
        throw new Error('Excel template is not allowlisted');
      }
      const root = await fs.realpath(templateRoot);
      const candidate = path.join(root, name);
      const resolved = await fs.realpath(candidate);
      // Reject all file symlinks, including those pointing within the root.
      if (resolved !== candidate || path.dirname(resolved) !== root) {
        throw new Error('Excel template escapes its private root');
      }
      const handle = await fs.open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size === 0) throw new Error('Invalid Excel template file');
        return await handle.readFile();
      } finally {
        await handle.close();
      }
    }
  });
}

module.exports = { createWebV6TemplateProvider };
