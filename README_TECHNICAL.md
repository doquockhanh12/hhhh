# IE104 Worker release demo

Ứng dụng dành riêng cho seminar, không xử lý tài khoản, thanh toán hoặc dữ liệu của người dùng thật. Ví dụ nghiệp vụ duy nhất là học phí minh họa: 100.000 đồng giảm 10% còn 90.000 đồng. Node.js chạy công cụ và bộ test. Backend triển khai chạy trong Cloudflare Workers.

## Các file có vai trò gì?

- `src/quote.mjs`: hàm nghiệp vụ chuẩn. Worker và test import trực tiếp. Build chép chính module này vào Static Assets để trình duyệt dùng cùng công thức.
- `src/worker.mjs`: Worker ES module với `fetch` handler, API JSON và binding Static Assets.
- `public/`: giao diện HTML/CSS/JavaScript tiếng Việt, không dùng CDN hoặc package ngoài lúc tải trang.
- `dist/public/`: đầu ra build, không commit. Wrangler cần dùng thư mục này cho `assets.directory`.
- `tests/`: kiểm thử nghiệp vụ và tích hợp Worker bằng `Request`/`Response` thật trên Node. Test không giả làm một lượt triển khai Cloudflare.
- `scripts/smoke.mjs`, `scripts/monitor.mjs`: gọi HTTP thật và ghi bằng chứng có thời điểm, release ID, status, body phản hồi.

Wrangler được pin ở `4.170.0` theo npm registry khi chuẩn bị demo. Dự án yêu cầu Node.js 22 trở lên, pipeline nên dùng Node.js 24.

## Hợp đồng cấu hình triển khai

Root workflow/đơn vị triển khai quản lý `wrangler.jsonc`. Cấu hình tối thiểu cần:

- Entry `main`: `src/worker.mjs`.
- `assets.directory`: `./dist/public`, `assets.binding`: `ASSETS`.
- `assets.run_worker_first`: `["/api/*"]` để API đi qua Worker.
- Các môi trường độc lập `staging` và `production`.
- Khai báo `vars` riêng cho từng môi trường: `ENVIRONMENT`, `RELEASE_ID`, `DEMO_INCIDENT`.
- `ENVIRONMENT`: `local`, `staging` hoặc `production`.
- `RELEASE_ID`: SHA commit/bản phát hành được đưa lên môi trường.
- `DEMO_INCIDENT`: `none` ở trạng thái bình thường. `quote-unavailable` chỉ dành cho màn sự cố trên ứng dụng demo này.

Không đưa Cloudflare API token, GitHub token hoặc dữ liệu bí mật vào `vars` công khai, repository hay bằng chứng HTTP. `/api/config` sử dụng allowlist, không trả toàn bộ `env`.

## Các lệnh phục vụ pipeline

```bash
npm ci
npm run check
npm test
npm run build
```

`npm run check` kiểm tra cú pháp và sự tồn tại các file đầu vào. `npm test` kiểm tra hành vi nghiệp vụ cùng HTTP handler. `npm run build` tạo Static Assets, không tự deploy.

`npm run dev` dành cho daemon preview được phê duyệt: tự build rồi chạy Node adapter tại địa chỉ `0.0.0.0`, cổng từ `PORT` hoặc mặc định 3000. Adapter gọi chính `Worker.fetch` và phục vụ Static Assets trên máy. Đây **không phải workerd**; `/api/config` và header `X-Demo-Runtime` nói rõ runtime local. Trong môi trường managed, người điều phối khởi động qua `sites-preview start`.

`npm run dev:workers` giữ đường chạy Wrangler `dev --local` thực sự cho GitHub CI hoặc máy cá nhân phù hợp. Runtime này cần các khả năng hệ điều hành mà sandbox managed có thể không cung cấp. Hai đường chạy dùng cùng `src/worker.mjs` và `src/quote.mjs`; kiểm chứng Workerd thật được thực hiện riêng trong CI.

## API và bằng chứng

| Endpoint | Ý nghĩa |
| --- | --- |
| `GET /api/health` | HTTP 200/status ok, hoặc 503/degraded khi có sự cố demo |
| `GET /api/config` | Runtime, môi trường và release ID công khai |
| `GET /api/courses` | Danh sách môn học, giá minh họa và ghi chú nguồn dữ liệu mẫu |
| `POST /api/quote` | Nhận JSON `{ "price": 100000, "discountPercent": 10 }`, trả `quote.total = 90000` khi công thức đúng |

Giá và mức giảm là tham số của phép tính demo, không phải yêu cầu mua hàng. Giá nhận số nguyên VND từ 0 đến 1 tỷ. Mức giảm nhận số nguyên từ 0 đến 100. Số tiền cuối cùng được làm tròn đến đồng gần nhất.

Mọi phản hồi API có `environment`, `releaseId`, `requestId`, `observedAt`. Response không cache. Log Worker ghi sự kiện và request ID, không ghi thông tin đăng nhập hoặc request body.

```bash
npm run smoke -- --url https://WORKER_URL --environment staging --release COMMIT_SHA --out evidence/staging-smoke.json
npm run monitor -- --url https://WORKER_URL --count 12 --interval-ms 2000 --out evidence/production-monitor.json
```

Smoke gọi health, tính báo giá thật rồi kiểm tra danh sách môn học. Nó kiểm tra HTTP, giá trị 90.000 và nhãn môi trường/release nếu được truyền vào. Kết quả không đạt trả mã thoát 1. Monitor cũng trả mã thoát 1 nếu có ít nhất một mẫu lỗi. Khi quay màn sự cố có chủ đích, người điều phối cần lưu đầu ra thất bại rồi tiếp tục bước phục hồi, không biến lỗi đó thành thành công.

## Kịch bản lỗi có kiểm soát

`npm run scenario:bug` chỉ đổi dấu trừ thành dấu cộng trong công thức đã nhận diện và cập nhật assets local. Lúc đó 100.000 đồng với mức giảm 10% thành 110.000 đồng. `npm test` phải fail. `npm run scenario:fix` phục hồi công thức đúng. Các lệnh không commit, push, chạy GitHub Actions hoặc deploy.

Sự cố cấu hình dùng `DEMO_INCIDENT=quote-unavailable`: bộ unit test với cấu hình bình thường vẫn xanh, nhưng Worker triển khai với cấu hình lỗi trả 503 cho báo giá và health. Smoke sau deploy sẽ bắt lỗi này. Chỉ áp dụng cờ này trên hai Worker dedicated demo đã được người dùng cho phép.

Rollback cần khôi phục đúng Worker version/cấu hình đã tốt, sau đó gọi smoke với release ID của bản được phục hồi. Giao diện không tự đổi về màu xanh. Nó chỉ hiển thị xanh sau phản hồi HTTP khỏe thực tế.

## Điều giao diện chứng minh và giới hạn

Giao diện gọi API thật, hiển thị mã HTTP, release, request ID và thời gian đo tại trình duyệt. Nhật ký health trong tab được tạo từ các yêu cầu thật mỗi 5 giây, tối đa sáu dòng. Khi lỗi API, ứng dụng không thay kết quả server bằng phép tính phía trình duyệt.

Module tính trong trình duyệt và Worker cùng nguồn, nhưng sự nhất quán giữa hai kết quả không bảo đảm nghiệp vụ đúng. Bộ test có các giá trị kỳ vọng độc lập để bắt trường hợp cả hai đều dùng công thức sai.

Các file CI/CD, URL triển khai, deployment/version ID và video được người điều phối thêm sau khi xác minh quyền truy cập thực tế. Nội dung dự án tự nó không chứng minh đã chạy trên GitHub hoặc Cloudflare.
