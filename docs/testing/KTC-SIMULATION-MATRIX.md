# KTC — Ma trận giả lập kiểm thử tổng thể (TEST)

Phạm vi: nhánh `test`, dữ liệu tổng hợp, source regression và môi trường giả lập cô lập. Đây là đặc tả testcase/tiêu chí nghiệm thu; trạng thái chỉ được đánh dấu PASS khi có log/artifact thực tế.

**An toàn bắt buộc**
- Không chạy write-path E2E trên MAIN, Cloudflare Worker từ xa hoặc database `worker_management_test`.
- Write-path E2E chỉ qua `scripts/stagingE2E.cjs`, API loopback và database dùng một lần tên chính xác `worker_management_e2e`.
- Load/write-burst chỉ trên `worker_management_staging_local` disposable có marker `DISPOSABLE_SYNTHETIC_TEST_ONLY`.
- Không commit token, mật khẩu, connection string hoặc dữ liệu nhân viên thật.

## 1. Quy ước kết quả

- **PASS:** kết quả thực tế khớp Expected; DB và workbook nhất quán.
- **FAIL:** chấp nhận/từ chối sai, sai quyền, sai dữ liệu, sai số liệu hoặc vượt ngưỡng.
- **BLOCKED:** thiếu môi trường/fixture/credential an toàn; không tính là PASS.
- **NOT RUN:** chưa thực thi.
- Mỗi lần chạy lưu commit SHA, workflow/run URL, OS/Node, profile fixture, timestamp, JSON, log, XLSX (nếu có), cleanup result.

## 2. Mô hình fixture chuẩn

| Trục | Dải giả lập | Quy tắc |
|---|---|---|
| Vai trò | worker, lead, manager, admin, super_admin/admin_ops nếu fixture hỗ trợ | Danh tính riêng; kiểm tra API, không chỉ UI |
| Công đoạn | GC, MAI, K1, K2, CAN, EP, XLBV, DO, SX3 | Process ID lấy từ master fixture |
| Ca | A, B, C, D | Phân bổ và lọc đúng ngày/ca |
| Công nhân | 1, 20, 50, 100, 200, 400 | Distinct worker ID/token |
| Máy | 1, 2, 5, 10, 20, 50, 100 | Máy có process/type/active status |
| Trạng thái | pending, approved, rejected | Run tag duy nhất để cleanup |
| Dữ liệu lớn | baseline 619; heavy-year 540,000 report | Đối chiếu 12 tháng × process |

### Quy tắc nghiệp vụ

- Backdate tối đa 14 ngày; ngày tương lai bị từ chối.
- MAI hỗ trợ nhiều máy theo rule công đoạn.
- DO/EP/CAN: một worker/một máy; K1/K2 theo rule một máy.
- GC máy tự động 5/6/7/11: output basis MACHINE; tối đa 4 máy/worker; máy dùng chung 1–2 worker; sản lượng/giờ vật lý chỉ tính một lần.
- Máy không thuộc nhóm auto/shared: output basis PRODUCT.
- Manager chỉ duyệt process thuộc scope; admin theo quyền được cấp.
- Sửa approved dùng `expected_updated_at`; stale update phải conflict.
- Định mức lịch sử phải dùng snapshot đúng thời điểm.
- Mã NV MAI/DO theo policy hiện hành chỉ gồm 3–4 chữ số.

## 3. Ma trận chức năng — báo cáo và dữ liệu

| ID | Ưu tiên | Kịch bản / dữ liệu | Expected |
|---|---|---|---|
| SIM-001 | P0 | Worker active đăng nhập | Token gắn đúng user/role/worker |
| SIM-002 | P0 | Worker inactive/không tồn tại/sai thông tin | Từ chối, không cấp token |
| SIM-003 | P0 | Tạo report hợp lệ cho process được gán | Một pending record đúng worker/process/date/shift |
| SIM-004 | P0 | Tạo report cho process không được gán | API từ chối, DB không ghi |
| SIM-005 | P0 | Retry cùng client_request_id | Idempotent, không tạo bản ghi thứ hai |
| SIM-006 | P0 | Logical duplicate với request ID khác | Challenge/từ chối theo duplicate contract |
| SIM-007 | P0 | Thiếu client_request_id | Từ chối, không ghi |
| SIM-008 | P0 | Ngày lùi đúng 14 ngày | Chấp nhận nếu dữ liệu còn lại hợp lệ |
| SIM-009 | P0 | Ngày lùi 15 ngày | Từ chối, không ghi |
| SIM-010 | P0 | Ngày tương lai | Từ chối, không ghi |
| SIM-011 | P0 | Số âm/ký tự ở trường số | Validation từ chối |
| SIM-012 | P1 | Tổng thời gian đúng giới hạn 12h | Chấp nhận nếu rule áp dụng |
| SIM-013 | P1 | Tổng thời gian >12h | Từ chối |
| SIM-014 | P1 | OK + NG + defect hợp lệ | Tổng hợp đúng; defect gắn đúng report |
| SIM-015 | P1 | NG thiếu defect bắt buộc/defect ngoài allowlist | Validation từ chối |
| SIM-016 | P1 | Worker sửa pending trong cửa sổ cho phép | Chỉ sửa report của chính mình |
| SIM-017 | P0 | Worker sửa report người khác | 403/permission denied; DB nguyên vẹn |
| SIM-018 | P0 | Worker sửa pending ngoài cửa sổ | Từ chối; DB nguyên vẹn |
| SIM-019 | P0 | Worker sửa report approved | Từ chối nếu không có quyền |
| SIM-020 | P0 | Refresh/logout/relogin | Phiên/token đúng contract; token revoked không dùng lại |

## 4. Ma trận công đoạn, máy và sản lượng

| ID | Ưu tiên | Kịch bản / dữ liệu | Expected |
|---|---|---|---|
| SIM-021 | P0 | MAI: 1 worker khai báo nhiều máy hợp lệ | Lưu đủ máy, không mất dòng |
| SIM-022 | P0 | DO: worker khai báo 2 máy | Từ chối theo rule 1 worker/1 máy |
| SIM-023 | P0 | EP: worker khai báo 2 máy | Từ chối |
| SIM-024 | P0 | CAN: worker khai báo 2 máy | Từ chối |
| SIM-025 | P1 | K1/K2 chọn máy hợp lệ | Chấp nhận đúng một máy |
| SIM-026 | P1 | K1/K2 máy không tồn tại/không thuộc process | Từ chối |
| SIM-027 | P0 | GC auto machine loại 5/6/7/11, một worker | Tạo physical event; output basis MACHINE |
| SIM-028 | P0 | GC auto: worker khai báo đúng 4 máy | Chấp nhận nếu tất cả máy hợp lệ |
| SIM-029 | P0 | GC auto: worker khai báo máy thứ 5 | Từ chối; không có event thừa |
| SIM-030 | P0 | GC shared: 2 worker cùng event vật lý | Machine output/hours tính một lần; worker credit riêng |
| SIM-031 | P0 | GC shared: worker thứ 3 khi giới hạn 1–2 | Từ chối/chặn; không nhân đôi event |
| SIM-032 | P0 | GC máy thường | Output basis PRODUCT |
| SIM-033 | P1 | Đổi máy sau khi chọn sản phẩm | Resolve lại sản phẩm/định mức |
| SIM-034 | P1 | Sản phẩm không thuộc máy/process/work type | API từ chối |
| SIM-035 | P1 | Standard active null/0/âm | Không cho dùng; integrity check phát hiện |
| SIM-036 | P0 | Report lịch sử trước khi định mức thay đổi | Dùng snapshot tại thời điểm ghi |
| SIM-037 | P1 | Ca A/B/C/D cùng ngày | Filter/tổng theo ca không gộp nhầm |
| SIM-038 | P1 | Hai worker cùng máy nhưng khác event/ca | Không gộp nhầm event |

## 5. Ma trận phân quyền và duyệt

| ID | Ưu tiên | Kịch bản / dữ liệu | Expected |
|---|---|---|---|
| SIM-039 | P0 | Manager thuộc MAI duyệt report MAI | Thành công; audit actor/time/status đúng |
| SIM-040 | P0 | Manager MAI duyệt report DO | 403; trạng thái không đổi |
| SIM-041 | P0 | Manager gọi API list process ngoài scope | Không lộ dữ liệu ngoài scope |
| SIM-042 | P0 | Lead gọi chức năng chỉ dành manager/admin | Bị từ chối |
| SIM-043 | P0 | Worker gọi approve/reject API | Bị từ chối |
| SIM-044 | P0 | Admin thao tác trong quyền được cấp | Thành công; audit đầy đủ |
| SIM-045 | P0 | User bị disable nhưng token cũ còn hạn | Request bị từ chối |
| SIM-046 | P0 | Sửa approved với expected_updated_at mới nhất | Thành công nếu có quyền |
| SIM-047 | P0 | Hai request sửa; request sau dùng expected_updated_at cũ | HTTP 409; không ghi đè âm thầm |
| SIM-048 | P1 | Reject report | Rejected, lý do/audit đúng; không xuất như approved |
| SIM-049 | P0 | Sửa filter/processId để vượt scope | API server vẫn từ chối |

## 6. Ma trận Excel và đồng bộ

| ID | Ưu tiên | Kịch bản / dữ liệu | Expected |
|---|---|---|---|
| SIM-050 | P0 | Xuất tháng nhiều process | Đủ sheet/mapping; tổng khớp DB canonical |
| SIM-051 | P0 | Ngày dd/mm/yyyy, STT reset theo ngày | Định dạng và STT đúng |
| SIM-052 | P0 | NG/defect/deduction động | Cột và tổng đúng, không mất dữ liệu |
| SIM-053 | P0 | GC shared machine nhiều worker | Giờ/sản lượng vật lý không nhân đôi; credit đúng |
| SIM-054 | P0 | Đối chiếu MAI/DO | Report, KQSX, OK, NG, worker/machine khớp DB |
| SIM-055 | P1 | Thiếu mã worker/employee mapping | Báo lỗi; không tự gán sai |
| SIM-056 | P1 | Mã MAI/DO có chữ/không phải 3–4 số | Không coi là mã hợp lệ |
| SIM-057 | P0 | Export và sync khi dữ liệu thay đổi | Snapshot/metadata nhất quán |
| SIM-058 | P1 | Mở workbook bằng Excel 2016 | Không #NAME?; công thức/giá trị đúng |
| SIM-059 | P1 | Tháng không có dữ liệu một process | Empty state theo template; không lỗi công thức |
| SIM-060 | P1 | Parse và round-trip XLSX | Workbook hợp lệ; sheet/rows/totals đúng |

## 7. Ma trận hiệu năng và tải

| ID | Ưu tiên | Tải / kịch bản | Expected |
|---|---|---|---|
| SIM-061 | P1 | 20 worker đọc 3 route trong testWorkerLoad | Đủ 3 route; error rate ≤0.1%; successful p95 ≤1500ms |
| SIM-062 | P1 | Ramp 20→50→100→200→400 worker, 60s mỗi mức | JSON từng mức; không auth error/thiếu route |
| SIM-063 | P0 | 400 synthetic worker write burst | Đủ 400 record; missing/duplicate/unexpected/mismatch=0; max ≤3000ms theo runner |
| SIM-064 | P1 | Excel HTTP concurrency 2/5/10/20, MAI và ALL | Payload yearMonth/process/partial đúng; không 401/403/429/503/timeout |
| SIM-065 | P1 | Desktop workbook concurrency 1/2/5 | Mỗi file mở được; hash/bytes/sheet/process count đúng |
| SIM-066 | P1 | Heavy-year 540,000 report | 12 tháng × 10 process; số lượng khớp fixture |
| SIM-067 | P2 | Soak 30–60 phút trên disposable fixture | Không memory leak/treo pool; error trong ngưỡng duyệt |
| SIM-068 | P2 | Stress vượt tải mục tiêu có kiểm soát | Xác định breaking point; degrade có kiểm soát |
| SIM-069 | P1 | Burst khi DB pool gần giới hạn | Không deadlock kéo dài; transaction không mất/nhân đôi |
| SIM-070 | P1 | Dashboard/report trên 619 và 540,000 rows | Số liệu đúng; đo p50/p95/p99; kiểm tra N+1 |

## 8. Mạng, phục hồi và bảo mật

| ID | Ưu tiên | Kịch bản / dữ liệu | Expected |
|---|---|---|---|
| SIM-071 | P0 | Client timeout sau commit; retry cùng request ID | Không duplicate |
| SIM-072 | P1 | Mất mạng trước khi request tới server | UI không báo thành công giả |
| SIM-073 | P1 | Mất mạng sau commit trước response | Retry idempotent; client đồng bộ lại |
| SIM-074 | P1 | Backend restart giữa request | Transaction commit/rollback nguyên tử |
| SIM-075 | P1 | DB disconnect/timeout | Lỗi an toàn; không lộ SQL/secret; rollback |
| SIM-076 | P0 | JWT sai chữ ký/hết hạn/refresh revoked | 401; không lộ dữ liệu |
| SIM-077 | P0 | IDOR: đổi reportId/userId/processId | 403/404; không đọc/sửa record người khác |
| SIM-078 | P0 | SQL injection trong filter/search/note | Không thực thi SQL; parameterized query |
| SIM-079 | P0 | XSS trong note/name/defect | Render escaped; không chạy script |
| SIM-080 | P0 | CORS/redirect/host ngoài allowlist | Bị chặn; không gửi credential sang origin khác |
| SIM-081 | P1 | Rate limit khi vượt ngưỡng | 429/lockout theo policy; API ổn định |
| SIM-082 | P0 | Secret scan source/build artifact | Không có token/password/connection string |
| SIM-083 | P1 | Audit approve/edit/reject/export/admin change | Actor/action/target/time/outcome đầy đủ; không ghi secret |
| SIM-084 | P1 | Integrity audit orphan/invalid temp/report | Chạy đủ checks; mọi bất thường được liệt kê |

## 9. Automation mapping hiện có

| Nhóm | Script/workflow | Phạm vi thực tế |
|---|---|---|
| Critical write E2E | `scripts/stagingE2E.cjs` → `scripts/zero-cost/critical-e2e.cjs` | Loopback only; exact DB guard; runner ghi JSON và cleanup; 24 checks theo runner |
| Fixture | `scripts/zero-cost/extract-synthetic-schema.cjs`, `seed-load-fixture.cjs` | 400 worker + 20 admin; 10 process; baseline 619 hoặc heavy-year 540,000 |
| Worker read load | `backend/scripts/testWorkerLoad.cjs` | Read-only 3 route; 1–400 distinct unexpired worker JWT |
| Worker write burst | `scripts/zero-cost/worker-write-burst.cjs` | 400 synthetic DO reports; disposable local DB |
| Excel HTTP | `backend/scripts/testExcelConcurrentLoad.cjs` | concurrency 2/5/10/20, MAI và ALL |
| Desktop Excel | `desktop/scripts/benchmark-concurrent-export.cjs` | Local workbook builder; không bao gồm Electron UI/IPC, TiDB hoặc NAS thật |
| Excel regression | `.github/workflows/desktop-cvk-excel-regression.yml`, `phase3-source-acceptance.yml` | Contract/smoke/XLSX CI; không thay UAT Windows vật lý |
| Load workflow | `.github/workflows/isolated-load-test.yml` | MySQL disposable local; write-only/full; JSON artifacts |
| Exit gate | `docs/PHASE3_EXIT_GATE.md`, `RELEASE-VALIDATION.md` | Source CI tách biệt staging UAT/release |

**Coverage caveat:** SIM-001…SIM-084 là yêu cầu kiểm thử tổng thể, không khẳng định tất cả đã tự động hóa. Case chưa có test function phải được đánh dấu MANUAL/NOT AUTOMATED và bổ sung test ở giai đoạn triển khai.

## 10. Gate nghiệm thu

### Gate A — Source regression
- Backend: syntax/check + toàn bộ backend tests.
- Frontend: typecheck + lint + tests + production build.
- Desktop: Excel smoke/regression + Windows CI runner.
- RBAC/security: permission matrix, auth identity binding, process scope, dependency audit.
- Tất cả trên cùng candidate commit; lưu run URL và SHA.

### Gate B — Synthetic load
- Disposable local MySQL có marker và schema đúng.
- Fixture xác nhận 400 workers, 20 admins, 10 processes; profile baseline/heavy-year đúng số lượng.
- Ramp 20/50/100/200/400 PASS.
- 400 write burst PASS; không thiếu/trùng/sai.
- Excel full mode PASS nếu bật; workbook/artifact mở được, số liệu khớp.

### Gate C — Isolated write E2E
- Writer session xác nhận chính xác `worker_management_e2e`.
- API loopback; không remote URL.
- Runner trả đủ 24/24 PASS; cleanup errors = 0; JSON artifact lưu thành công.
- Không dùng `worker_management_test` hoặc MAIN.

### Gate D — UAT/release (ngoài phạm vi giả lập)
- TiDB staging cô lập, migration/backup/restore có bằng chứng.
- KTC Windows target device kiểm tra Electron UI/IPC, đường dẫn lưu và NAS.
- Manager/lead/worker UAT với synthetic accounts.
- Có quyết định go/no-go; source CI xanh không tự cấp quyền phát hành.

## 11. Baseline trạng thái khi tạo tài liệu

| Thành phần | Trạng thái |
|---|---|
| Đặc tả SIM-001…SIM-084 | COMPLETE — ở mức tài liệu |
| Automation mapping | COMPLETE — đối chiếu script/workflow hiện có |
| Chạy toàn bộ ma trận | NOT RUN — chưa có artifacts cho từng gate trong phiên này |
| Backend transaction/rollback/source verification CI đã ghi nhận | PASS — chỉ cho run tương ứng, không thay toàn bộ source gate |
| 400 worker ramp/write burst | NOT RUN trong phiên này |
| Excel concurrency full mode | NOT RUN trong phiên này |
| 24 write-path E2E | NOT RUN trong phiên này |
| Physical Windows/NAS UAT | NOT RUN; cần thiết bị thực |
| Phase 3 operational acceptance | NOT ACCEPTED cho tới khi Gate B/C/D có bằng chứng |

## 12. Kết luận

Ma trận hoàn tất ở mức **đặc tả kiểm thử**: 84 kịch bản, mức ưu tiên, input, expected, automation mapping và gate nghiệm thu. Đây **không phải báo cáo kết quả chạy**. Chỉ chuyển case sang PASS khi có artifact thực tế trên đúng commit và môi trường an toàn.
