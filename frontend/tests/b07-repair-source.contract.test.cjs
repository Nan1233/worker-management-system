'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// Static regression anchors for provisional B07 criteria; not runtime acceptance.
const cases = [
  [
    "40",
    "pages/manager/Statistics.tsx",
    "r=>r.report_count>0"
  ],
  [
    "41",
    "pages/manager/Statistics.tsx",
    "loadError?<section role=\"alert\""
  ],
  [
    "42",
    "pages/manager/Workers.tsx",
    "current.getMonth() === now.getMonth()"
  ],
  [
    "44",
    "pages/worker/Profile.tsx",
    "\"Chưa xác định\""
  ],
  [
    "45",
    "hooks/useNotificationBadge.ts",
    "if (mountedRef.current) publishNotificationCount(0);"
  ],
  [
    "46",
    "main.tsx",
    "window.location.pathname.replace"
  ],
  [
    "47",
    "main.tsx",
    "try { localStorage.setItem(\"ktcTheme\", resolvedTheme); } catch"
  ]
];
for (const [id, file, anchor] of cases) {
  test('FIX'+id+' retains source repair', () => {
    const source = fs.readFileSync(path.join(__dirname,'../src',file),'utf8');
    assert.ok(source.includes(anchor), file+' missing repair anchor');
  });
}
