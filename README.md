# IE104 Release Lab

Ứng dụng seminar nhỏ để nhìn rõ đường đi từ **local → CI → staging → production**, và cách phát hiện, khôi phục một sự cố có kiểm soát.

**Repo:** https://github.com/doquockhanh12/hhhh

## Một quy tắc, đủ để thấy lỗi

**100.000đ giảm 10% phải còn 90.000đ.**

Website gửi yêu cầu đến `POST /api/quote` và hiển thị số tiền, mã HTTP, release SHA và request ID thực sự nhận được. Nhật ký trên trang gọi `GET /api/health` mỗi 5 giây. Số tiền và khóa học là dữ liệu minh họa.

| Môi trường | Chạy ở đâu | Mục đích |
|---|---|---|
| Local / Dev | Node adapter hoặc Wrangler local trên máy phát triển | Thử thay đổi và chạy test trước khi push |
| Staging | Worker riêng `ie104-seminar-staging` | Kiểm tra bản phát hành trên hạ tầng Cloudflare |
| Production demo | Worker riêng `ie104-seminar-production` | Chạy bản đã qua staging; diễn tập sự cố và rollback |

Hai Worker không dùng cơ sở dữ liệu, không có dữ liệu người dùng thật. Nhãn môi trường và release trên giao diện lấy từ API, không phải nút giả lập trạng thái CI.

## Chạy local

Yêu cầu Node.js 24 và npm.

```bash
npm ci
npm run dev
```

`npm run dev` là Node HTTP adapter dùng chính `Worker.fetch` và static assets của ứng dụng. Nó giúp mở giao diện local, nhưng **không thay thế kiểm tra runtime workerd**. Để chạy runtime Workers trên máy có hỗ trợ:

```bash
npm run dev:workers
```

## Kiểm thử và tạo lỗi có chủ đích

```bash
npm run check
npm test
npm run build
npm run scenario:bug
npm test
npm run scenario:fix
npm test
```

`scenario:bug` đổi phép trừ thành phép cộng trong cùng module mà API, trình duyệt và test sử dụng. Bộ test kiểm tra cả giá trị 90.000, biên 0%/100%, dữ liệu đầu vào, phản hồi Worker, lỗi cấu hình và việc không làm lộ secret qua API công khai. Luôn chạy `scenario:fix` trước khi chuẩn bị bản phát hành tốt.

## Pipeline

1. Push `develop` chạy kiểm tra source, unit/handler test, build, HTTP integration trên workerd và kiểm thử trình duyệt có video.
2. CI đạt yêu cầu mới được deploy staging; sau đó kiểm tra HTTPS, môi trường và đúng release SHA.
3. Đưa đúng SHA đã qua staging lên `main` để kích hoạt production. Workflow xác minh kết quả staging trước khi deploy.
4. Sau deploy, smoke test và video trình duyệt xác nhận dịch vụ đang phục vụ. Một bước deploy thành công tự nó chưa xác nhận chức năng đúng.
5. Diễn tập sự cố chỉ nhắm vào Worker production demo riêng. Ghi lại version tốt trước khi gây HTTP 503; rollback về đúng version đó rồi kiểm tra HTTP 200.

Nhánh `demo/ci-*` dùng khi chỉ cần diễn tập CI mà không deploy. Workflow và mã hỗ trợ nằm trong `.github/workflows/` và `scripts/release-*.mjs`.

## Kết nối Cloudflare một lần

Trong repo, mở **Settings → Secrets and variables → Actions** và tạo hai repository secrets:

| Tên secret | Giá trị |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | ID tài khoản chứa các Worker demo |
| `CLOUDFLARE_API_TOKEN` | Token được cấp quyền deploy các Worker demo trong tài khoản đó |

Token cần đủ quyền tạo hai Worker ở lần deploy đầu tiên. Khi dùng Worker đã tạo sẵn, có thể thu hẹp phạm vi quyền. Không ghi token vào mã nguồn, `.env.example`, commit, log hoặc chat.

URL `workers.dev` được lấy từ kết quả triển khai thực tế. Không cần tự đoán URL hay thêm custom domain. Nếu bạn bật required reviewers cho GitHub environment `production`, job sẽ chờ người được cấu hình phê duyệt; riêng tên `environment: production` không tự tạo người duyệt.

## Video và bằng chứng

Các workflow lưu artifact chứa log, JSON phản hồi HTTP, thông tin commit/run và video E2E. Video dùng chế độ lưu cả ca thành công lẫn thất bại. Tên artifact có run ID để đối chiếu với lần chạy GitHub Actions.

Video kiểm thử ghi thao tác của trình duyệt trên ứng dụng thật. Log và trạng thái CI phải được đọc từ đúng run; không dùng một màn hình xanh mô phỏng để thay thế bằng chứng.

## Giới hạn của bài demo

Rollback phục hồi phiên bản Worker, không đảo ngược dữ liệu ngoài Worker và không tự sửa source Git. Demo không dùng database để phần khôi phục dễ quan sát; dự án có database cần thêm kế hoạch migration và tương thích dữ liệu.

Các URL triển khai, run ID, commit và video được cập nhật từ lần chạy thực tế. Việc có file workflow trong repo chưa có nghĩa là Cloudflare đã được kết nối hoặc deployment đã thành công.

## Tài liệu chính thức

- [Cloudflare Workers với GitHub Actions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
- [Rollback phiên bản Worker](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- [Ghi video bằng Playwright Test](https://playwright.dev/docs/videos)
- [Mô tả kỹ thuật của ứng dụng](README_TECHNICAL.md)
