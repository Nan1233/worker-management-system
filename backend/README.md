# KTC Production Control — Backend

API quản lý sản xuất và báo cáo công nhân, sử dụng Node.js, Express và MySQL/TiDB.

## Cấu trúc

- `server.js`: điểm vào của Express.
- `cloudflare-entrypoint.js`, `cloudflare-worker.js`: điểm vào và runtime Cloudflare Workers.
- `routes/`, `middleware/`, `controllers/`: định tuyến, kiểm soát truy cập và xử lý HTTP.
- `services/`, `domain/`, `models/`, `utils/`: nghiệp vụ, tính toán, truy cập dữ liệu và tiện ích.
- `config/`, `templates/`: cấu hình và mẫu Excel.
- `scripts/`, `tests/`: công cụ vận hành và kiểm thử.
- `../shared/`: logic dùng chung với các thành phần khác.

## Kiểm tra source không build

Từ thư mục `backend`, với Node.js 22 (phiên bản dùng trong CI):

```sh
npm run check
```

Lệnh trên kiểm tra cú pháp và cấu trúc source, không khởi động API hay ghi database.

## Chạy local

Chỉ chạy với cấu hình môi trường và database đã được xác minh là an toàn cho phát triển:

```sh
npm ci
npm start
```

## Lưu ý môi trường TEST

Cấu hình `wrangler.jsonc` hiện ghi nhận TEST dùng chung database production. Không chạy seed, migration, repair hoặc kiểm thử ghi dữ liệu khi chưa xác nhận database riêng. Không đưa thông tin kết nối hoặc secrets vào Git.

Ứng dụng Electron và lệnh đóng gói Windows thuộc `../desktop/`, không thuộc Backend.
