const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("mobile worker nav contains five primary destinations and no logout item", () => {
  const s = read("src/layouts/WorkerLayout.tsx");
  assert.match(s, /const navigationItems:[\s\S]*Tổng quan[\s\S]*Sản xuất[\s\S]*Lịch sử[\s\S]*Thông báo[\s\S]*Cá nhân/);
  assert.doesNotMatch(s, /label: "Trang chủ"/);
  const mobileNav = s.split('className="worker-mobile-nav"')[1] || "";
  assert.match(mobileNav, /visibleItems\.map/);
  assert.doesNotMatch(mobileNav, /handleLogout|worker-logout|Đăng xuất/);
});

test("worker accepts any Internet path and does not gate on company IP", () => {
  const s = read("src/pages/worker/ProcessPage.tsx");
  assert.doesNotMatch(s, /getCompanyNetworkAccess|networkAllowed|networkChecking/);
  const workflow = read('src/pages/worker/processSubmitWorkflow.ts');
  assert.match(s, /createProcessSubmitWorkflow\(/);
  assert.doesNotMatch(workflow, /getCompanyNetworkAccess|networkAllowed|networkChecking/);
  assert.match(workflow, /if \(!navigator\.onLine\)/);
  assert.match(workflow, /queueRemainingMachineReports\(payloads\)/);
});
