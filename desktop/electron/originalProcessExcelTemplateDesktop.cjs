"use strict";
const fs = require("fs");
const path = require("path");
const TEMPLATE_ROOT = process.resourcesPath && fs.existsSync(path.join(process.resourcesPath, "templates"))
  ? path.join(process.resourcesPath, "templates")
  : path.resolve(__dirname, "../../backend/templates");
function templatePath(file) { return path.join(TEMPLATE_ROOT,file); }
async function loadTemplate(workbook, filename, code) {
    if (!fs.existsSync(filename)) {
      const error = new Error("Chưa cài mẫu Excel gốc cho "+code+": "+filename+". Chạy scripts/installProcessTemplates.cjs trước khi xuất.");
      error.code = "KTC_ORIGINAL_EXCEL_TEMPLATE_MISSING";
      throw error;
    }
    await workbook.xlsx.readFile(filename);
}
module.exports = { TEMPLATE_ROOT, templatePath, loadTemplate };
