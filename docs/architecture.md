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
