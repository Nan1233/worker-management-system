# Kiến trúc KTC Production Control

Nguồn chuẩn gồm `backend`, `frontend` và `desktop`. Mã Electron chỉ tồn tại trong `desktop/electron`. Quyền công đoạn lấy từ `worker_processes`; cấu hình `PROCESS_SELECTIONS` chỉ phục vụ hiển thị giao diện.

## Ranh giới trách nhiệm

- Frontend: giao diện, trạng thái, validation trải nghiệm và gọi API; Backend vẫn quyết định quyền và tính hợp lệ nghiệp vụ.
- Backend: Route khai báo endpoint/middleware; Controller chuyển đổi request/response; Service điều phối nghiệp vụ, transaction và audit; Model truy cập dữ liệu qua executor; config cung cấp hạ tầng. Utils/domain không import Controller hoặc Service điều phối.
- Desktop: Electron Main quản lý vòng đời, IPC và điều phối; HTTP transport, journal, receipt, workbook và đường dẫn tách thành module riêng. Không thay đổi chính sách IPC hoặc quyền API khi refactor.
- Shared: hợp đồng và phép tính dùng chung, không import ngược ứng dụng.

## Luồng xóa báo cáo tạm

Route → productionTempDeleteController → productionTempDeleteService → productionTempDeleteModel. Service sử dụng cùng connection cho khóa dòng, phạm vi quản lý, snapshot, cập nhật, audit và commit; lỗi đi qua rollback trước release. Các truy vấn SQL nằm ở Model. Cache chỉ invalidated sau khi Service thành công.

## Trạng thái audit

Ranh giới trên là kiến trúc mục tiêu, không phải xác nhận mọi module đã tuân thủ. Các luồng approval/update/review/CVK còn phụ thuộc ngược cần xử lý riêng; chưa xác minh dependency graph toàn repository. Không đánh dấu đạt runtime khi chưa chạy test/build được cấp phép.

## Phase 1 — dependency boundaries (2026-12-03)

- Pure machine policy lives in `backend/domain/processMachinePolicy.js`; the previous service path is a compatibility export. Validation imports the domain directly. No policy values, process mappings or runtime contracts changed.
- `scripts/sourceDependencyAudit.cjs` now also flags Model → Service and Utils/Domain → Service/Controller/Route as review candidates. A candidate is not proof of a cycle; the Tarjan SCC output is separate.
- Run `npm run audit:source` on a clean `test` checkout with frontend dependencies installed to capture the full graph and baseline. Literal relative references only; dynamic paths and aliases are not fully resolved. Do not infer a clean full graph from a partial review.
- Existing Model-to-Service dependencies in approval/update/product standards require separate transaction-preserving refactors. Do not relocate database writes or audit side effects without regression coverage.

- Factory machine rules now live in `backend/domain/factoryMachineRuleService.js`; the old service path re-exports the same object. The update model imports the domain directly. The worker edit timestamp helper now lives in `utils/workerEditWindowPolicy.js`; the model retains its legacy `_getWorkerEditWindowStart` export. SQL, transaction ownership, audit, flags and version checks are unchanged. The approval transaction remains a separate follow-up requiring regression validation.

- Product standard lookup orchestration now lives in `services/productStandardLookupService.js`. The controller calls that service; `models/productStandardModel.js` retains its two SQL catalogue queries. The historical resolver, route middleware, response fields and validation are unchanged. The GC source contract test follows the new service entry point.

- Approval selection and ID normalization now live in `backend/domain`; the old Model paths remain compatibility exports. The approval Model and shared database adapter import the pure modules directly. The selection, version guard, SQL and transaction sequence remain unchanged. Source-contract tests inspect the canonical Domain implementation; runtime tests may still use legacy paths.

- Approval standard snapshot checks live in `services/productionTempApprovalSnapshotService.js`. The approval model injects its existing transaction-bound machine-line reader. The validator receives the same connection, resolver and cache, and preserves machine-event checks, standard resolution, CVK/other-work guards, and error contracts. Approval SQL, transaction ownership and sequence remain in the model pending full regression validation.

- Legacy v1 approved snapshot projection is a pure Domain module (`domain/legacyApprovedSnapshot.js`). SQL builders, sequential reads and transaction ownership remain unchanged in the approval model.

- Review audit payloads are pure Domain functions. Review notifications use a separate service with injected AuditService; transaction audit and post-commit delivery call sites remain unchanged.

- Submission master-detail resolution and child-total validation are separate modules; the submission orchestrator retains the original invocation order and transaction ownership.

- Daily-hours persistence checks share a dedicated model policy module. Create, update and submission preflight retain distinct validation functions, original SQL, error payloads and lock ordering.

- Submission audit snapshots and batched history writes live in productionTempSubmissionAuditService; the orchestrator injects the existing rollback handler and retains the post-create invocation.

- Approved machine-line integrity verification is a Domain function; the approval model retains SQL and fail-closed verification before defect insertion.

- Temp report defect and deduction persistence is isolated in productionTempDetailWriteModel. The create model retains the existing public methods via composition.

- Approved duplicate lookup no longer mutates the create model at service import time. The submission path explicitly uses findSimilarApprovedReportWithoutRowLock, retaining its existing SQL; the original locked model method remains available. Lock-policy unification requires separate concurrency validation.

- Standard resolution pure policy (dates, decimal validation, historical effective ranges, work types and snapshot consistency) is isolated in domain/standardResolutionPolicy. The resolver retains its existing public exports, query injection and cache ownership.

- Product standard lookup SQL and warmed-row filtering are isolated in a model factory with injected query/cache dependencies. Frontend access-token expiry policy is separate from the Axios session lifecycle.

- Worker draft persistence warning lifecycle is isolated in useProcessDraftSaveWarning, retaining one warning per mounted page and event listener cleanup.
