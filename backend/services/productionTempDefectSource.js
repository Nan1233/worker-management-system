"use strict";

// Machine-line NG is authoritative after machine-line validation. Never merge
// the duplicate/legacy parent breakdown into it; that would double-count NG.
// Manual reports (including legacy reports without machine lines) keep the
// existing parent breakdown. No quantities or classifications are invented.
function selectReportDefects(machineLines, parentDefects) {
    if (!Array.isArray(machineLines) || machineLines.length === 0) {
        return Array.isArray(parentDefects) ? parentDefects : [];
    }
    return machineLines.flatMap((line) => Array.isArray(line?.defects) ? line.defects : []);
}
module.exports = { selectReportDefects };
