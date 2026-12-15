# Source coverage — REM-004 baseline

Git tree at 2eac71cb4a916469c9045631a30df4f3abdcc852: 1813 tracked blobs, recursive listing not truncated. Inventory is not semantic audit. Prior conversation evidence identifies these 37 unique paths as requested/retrieved in full or part; historical output truncation means full-file completion is not established. 2.04% is a retrieval footprint, not audited LOC. Other paths remain unreviewed or unproven.

- PARTIAL / RETRIEVED: `README.md`
- PARTIAL / RETRIEVED: `package.json`
- PARTIAL / RETRIEVED: `docs/RC_2026_12_09_RELEASE_NOTES.md`
- PARTIAL / RETRIEVED: `backend/package.json`
- PARTIAL / RETRIEVED: `backend/wrangler.jsonc`
- PARTIAL / RETRIEVED: `backend/server.js`
- PARTIAL / RETRIEVED: `backend/worker.js`
- PARTIAL / RETRIEVED: `backend/routes/authRoutes.js`
- PARTIAL / RETRIEVED: `backend/routes/productionRoutes.js`
- PARTIAL / RETRIEVED: `backend/routes/productionTempRoutes.js`
- PARTIAL / RETRIEVED: `backend/routes/reportExportRoutes.js`
- PARTIAL / RETRIEVED: `backend/middleware/authMiddleware.js`
- PARTIAL / RETRIEVED: `backend/middleware/fastAuthMiddleware.js`
- PARTIAL / RETRIEVED: `backend/middleware/permissionMiddleware.js`
- PARTIAL / RETRIEVED: `backend/middleware/approvedReportEditLock.js`
- PARTIAL / RETRIEVED: `backend/controllers/companyExcelDataController.js`
- PARTIAL / RETRIEVED: `backend/controllers/productionTempController.js`
- PARTIAL / RETRIEVED: `backend/controllers/productionTempManagementController.js`
- PARTIAL / RETRIEVED: `backend/controllers/productionTempControllerUtils.js`
- PARTIAL / RETRIEVED: `backend/services/processAuthorizationService.js`
- PARTIAL / RETRIEVED: `backend/utils/authUserCache.js`
- PARTIAL / RETRIEVED: `backend/config/validateEnvironment.js`
- PARTIAL / RETRIEVED: `desktop/package.json`
- PARTIAL / RETRIEVED: `desktop/electron/excelDbSync.cjs`
- PARTIAL / RETRIEVED: `desktop/electron/securityPolicy.cjs`
- PARTIAL / RETRIEVED: `frontend/package.json`
- PARTIAL / RETRIEVED: `shared/excelSyncContract.cjs`
- PARTIAL / RETRIEVED: `shared/productionOutput.cjs`
- PARTIAL / RETRIEVED: `shared/productionMetricPrimitives.cjs`
- PARTIAL / RETRIEVED: `backend/services/managerReportPaginationService.js`
- PARTIAL / RETRIEVED: `backend/utils/reviewBatchPolicy.js`
- PARTIAL / RETRIEVED: `backend/services/productionTempReviewService.js`
- PARTIAL / RETRIEVED: `backend/utils/httpError.js`
- PARTIAL / RETRIEVED: `backend/tests/excel-db-sync-backup.test.js`
- PARTIAL / RETRIEVED: `desktop/tests/excelReportIdValidation.test.cjs`
- PARTIAL / RETRIEVED: `desktop/tests/deep-security-boundary.test.cjs`
- PARTIAL / RETRIEVED: `frontend/tests/mobile-build-scripts.test.cjs`

No binary workbook inspection or complete migration, workflow, UI, test, SQL coverage claimed.

## REM-005 additional retrieved paths (not full-system acceptance)
- RETRIEVED / PARTIAL REVIEW: `backend/services/rejectSelectedTempReportsService.js`
- RETRIEVED / PARTIAL REVIEW: `backend/models/productionTempApprovalSelection.js`
- RETRIEVED / PARTIAL REVIEW: `backend/domain/productionTempApprovalSelection.js`
- RETRIEVED / PARTIAL REVIEW: `backend/utils/databaseErrorLogFields.js`
- RETRIEVED / PARTIAL REVIEW: `backend/services/refreshSessionService.js`
- RETRIEVED / PARTIAL REVIEW: `backend/controllers/authController.js`
- RETRIEVED / PARTIAL REVIEW: `backend/config/cloudflareDeploymentProfile.cjs`
- RETRIEVED / PARTIAL REVIEW: `backend/services/productionTempReviewScopeService.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/reject-selected-release.contract.test.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/review-target-version-conflict.test.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/cvk-existing-report-process-id.test.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/review-rejection-row-lock.contract.test.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/review-scope-query-rbac-lock-regression.test.js`

## REM-006 retrieved paths (partial cross-module review)
- RETRIEVED / PARTIAL REVIEW: `frontend/src/config/version.ts`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/WorkerLayout.tsx`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/AdminLayout.tsx`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/ManagementLayout.tsx`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/MasterControlLayout.tsx`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/pages/Login.tsx`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/ManagementLayout.css`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/ManagementSidebarCompact.css`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/WorkerLayout.css`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/AdminLayout.css`
- RETRIEVED / PARTIAL REVIEW: `frontend/src/layouts/ManagementHeaderLayoutFinal.css`
- RETRIEVED / PARTIAL REVIEW: `frontend/vite.config.ts`
- RETRIEVED / PARTIAL REVIEW: `frontend/tsconfig.app.json`
- RETRIEVED / PARTIAL REVIEW: `frontend/scripts/forceFrontendVersion.cjs`
- RETRIEVED / PARTIAL REVIEW: `backend/services/machinePerformanceService.js`
- RETRIEVED / PARTIAL REVIEW: `backend/tests/kqd-canonicalization.test.js`

## REM-009 partial review
- `backend/services/productionMachineReportGrouping.js`
- `backend/services/productionTempSubmissionService.js`
- `backend/services/processExtraDataValidationService.js`
- `backend/services/productionTempReportPayloadService.js`
- `backend/utils/gcMachineWorkType.js`
- `backend/utils/productionOperationNormalization.js`
- `backend/domain/gcKqdObservations.js` (new)

## Final integration batch 1
- RETRIEVED / FOCUSED REVIEW: `frontend/src/pages/manager/approvedReportsPresentation.ts`
- RETRIEVED / FOCUSED REVIEW: `backend/utils/authUserCache.js`
- RETRIEVED / FOCUSED REVIEW: `backend/tests/auth-cache-invalidation.test.js`
- RETRIEVED / FOCUSED REVIEW: `frontend/tests/enterprise-hardening.test.cjs`
- RETRIEVED / FOCUSED REVIEW: `frontend/tests/product-machine-suggestion-filter.test.cjs`
- RETRIEVED / FOCUSED REVIEW: `frontend/tests/toast-click-shield.contract.test.cjs`
- RETRIEVED / FOCUSED REVIEW: `frontend/public/sw.js`
- RETRIEVED / FOCUSED REVIEW: `frontend/package.json`
