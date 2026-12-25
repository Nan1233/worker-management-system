// GC machine-line time input: Worker enters "Thời gian chạy thực tế" + "Thời gian trừ".
// "Tổng thời gian" must stay read-only and be computed as actual + deduction, mirroring
// the pattern already used by ProcessTimeDeductionSection.tsx for non-machine reports.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const basic = fs.readFileSync(path.join(root, "src/pages/worker/components/ProcessBasicInfoSection.tsx"), "utf8");
const payload = fs.readFileSync(path.join(root, "src/pages/worker/processReportSubmission.ts"), "utf8");
const edit = fs.readFileSync(path.join(root, "src/pages/worker/WorkerReportEditV2.tsx"), "utf8");

test("machine line allows actual-time entry and shows a computed read-only gross total", () => {
  assert.match(basic, /label>Thời gian chạy thực tế/);
  assert.match(basic, /isMaiStyleProcess \? "Thời gian dừng máy" : isEpProcess \? "Thời gian trừ giờ" : "Thời gian trừ"/);
  assert.match(basic, /data-worker-time="machine-total"/);
  assert.match(basic, /data-worker-time-value="machine-total" value=\{formatMachineHours\(getMachineActualMinutes\(line\) \+ getMachineDeductionMinutes\(line\)\)\} readOnly/);
  assert.match(basic, /worker-time-grid machine-worker-time-grid/);
  assert.match(basic, /data-worker-time="machine-actual"/);
  assert.match(basic, /data-worker-time="machine-deduction"/);
  assert.match(basic, /machine-detail-values-row/);
  const details = fs.readFileSync(path.join(root, "src/pages/worker/components/MachineDetailSections.tsx"), "utf8");
  assert.match(details, /Chi tiết trừ giờ/);
  assert.match(basic, /Chi tiết lỗi NG/);
  // The gross total is derived for validation and deliberately has no editable or visible input.
  // No editable field should still be labelled as the old "Thời gian máy" (direct gross input).
  assert.doesNotMatch(basic, />Thời gian máy</);
});

test("machine actual-time/minutes handlers cap the total (actual + deduction) at 12 hours", () => {
  assert.match(basic, /const getMachineActualMinutes/);
  assert.match(basic, /const getMachineDeductionMinutes/);
  assert.match(basic, /updateMachineActualHours/);
  assert.match(basic, /updateMachineActualMinutes/);
  assert.match(basic, /hours \* 60 \+ currentMinutes \+ deductionMinutes > MAX_TOTAL_WORK_MINUTES/);
});

test("submission payload sends actual_time_hours and derives machine_time_hours as actual + deduction, never a direct gross input", () => {
  assert.match(payload, /actual_time_hours:lineActualTimeHours, machine_time_hours:lineActualTimeHours\+lineDeductionHours/);
});

test("edit flow preserves MAI saved runtime including unknown and derives other runtime from gross minus deduction", () => {
  assert.match(edit, /actualTimeHours = isMai \? line\.actual_time_hours : Math\.max\(0, n\(line\.machine_time_hours\) - deductionTimeHours\)/);
  assert.match(edit, /const time = actualTimeHours == null \|\| s\(actualTimeHours\)\.trim\(\) === "" \? \{ hours: "", minutes: "" \} : hm\(Number\(actualTimeHours\)\)/);
});
