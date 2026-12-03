# Cấu hình Cloudflare chờ chủ tài khoản duyệt

Ngày chuẩn bị: 03/12/2026. Trạng thái: chưa áp dụng cấu hình từ tài liệu này.

Hệ thống phê duyệt tự động đã từ chối lần PATCH cấu hình build của Worker `hhhh`, vì việc thay lệnh build/deploy và tắt preview có thể thay đổi hoặc chặn các lần phát hành sau. Cần chủ tài khoản duyệt phạm vi cụ thể dưới đây trước khi thử áp dụng lại.

## Tài nguyên và hành vi

| Môi trường | Worker | Nhánh | URL sau khi phát hành |
| --- | --- | --- | --- |
| local/dev | chạy trên máy phát triển | mã đang sửa | địa chỉ local của máy |
| staging | tạo mới `hhhh-staging` | `develop` | `https://hhhh-staging.dquockhanh2006.workers.dev` |
| production của demo | dùng Worker có sẵn `hhhh` | giữ `main` | `https://hhhh.dquockhanh2006.workers.dev` |

Hai Worker cloud đọc repository `doquockhanh12/hhhh`. Cấu hình Builds tắt Preview Builds và giữ root directory `/`. Việc này giới hạn các bản phát hành tự động vào hai nhánh đã nêu. Bật địa chỉ `workers.dev` khi deploy. Bật log và trace theo `wrangler.jsonc` để quan sát sự cố.

Build command của cả hai Worker:

```sh
npm ci && npm run check && npm audit --audit-level=high && npm test && npm run build
```

Deploy command của staging:

```sh
node scripts/native-release.mjs --environment staging
```

Deploy command của production:

```sh
node scripts/native-release.mjs --environment production
```

Build variables:

```text
NODE_VERSION=24
SKIP_DEPENDENCY_INSTALL=1
WRANGLER_SEND_METRICS=false
```

Dùng kết nối GitHub và build token đã được chọn trong Cloudflare. Không cần sao chép token sang GitHub. Native script chờ CI của đúng commit; production còn phải xác minh staging đã thành công trên cùng commit. Khi kiểm tra thất bại hoặc không xác minh được, script chặn deploy.

## Quay demo sự cố và khôi phục

Sau khi hai môi trường cloud hoạt động và ghi nhận được version UUID thật, lưu phiên bản production đang khỏe mạnh làm mốc khôi phục. Tiêm lỗi cấu hình có kiểm soát `DEMO_INCIDENT=quote-unavailable` trên Worker demo `hhhh`; API demo trả HTTP 503 trong lúc quay. Sau khi trình duyệt ghi nhận lỗi thật, chuyển deployment về version khỏe mạnh đã lưu, rồi xác minh HTTP 200, phép tính đúng và version ID.

Ảnh hưởng dự kiến: URL production của demo có một khoảng gián đoạn trong lúc quay. Việc đổi cấu hình build sẽ thay cách các commit sau được phát hành: chỉ deploy khi qua gate. Không có thao tác mua dịch vụ hoặc thay DNS/custom domain trong phạm vi này. Worker khác trong tài khoản không thuộc kế hoạch.

Video và slide chỉ ghi nhận bước nào đã chạy thực tế; một cấu hình được chuẩn bị hoặc duyệt chưa phải bằng chứng deployment thành công.
