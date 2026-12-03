# Luồng seminar: kiểm thử, phát hành và phục hồi

## Kiến trúc đang dùng

GitHub Actions kiểm thử, xác minh và quay video. Cloudflare Workers Builds deploy bằng kết nối repository đã có. Credential deploy ở Cloudflare; GitHub observer không cần Cloudflare secrets.

| Môi trường | Nhánh | Worker hoặc runtime | Điều kiện |
| --- | --- | --- | --- |
| local/dev | mã đang phát triển | Node adapter; workerd trong integration/E2E của CI | Sửa và chạy test sớm |
| staging | `develop` | `hhhh-staging` | Job `ci` của đúng commit thành công |
| production demo | `main` | `hhhh` | `verify_release` thành công, staging cùng SHA đã xanh và vẫn khỏe |

Lệnh và biến build ở [NATIVE-BUILDS.md](NATIVE-BUILDS.md). Cài gate trước khi đưa source lên nhánh Cloudflare theo dõi; tắt Preview Builds để nhánh quay video không tạo bản phát hành khác. Native build dùng public GitHub API của repository cố định; lỗi đọc metadata hoặc rate limit chặn deploy.

## Bảy cổng kiểm tra

| Cổng | Mục đích |
| --- | --- |
| Dependency audit | Chặn advisory mức high/critical trong dependency đã cài |
| Syntax | Phát hiện source/script không parse được |
| Unit và Worker handler | Quy tắc giá, biên 0%/100%, input sai, lỗi cấu hình, thông tin public |
| Build | Tạo static assets đúng source |
| HTTP integration | Gọi workerd thật, kiểm tra API, status và assets |
| Browser E2E | Thao tác UI, xác nhận kết quả và giữ video |
| Wrangler dry run | Kiểm tra bundle và bindings trước deploy |

Một số bước dùng `continue-on-error` để vẫn quay được màn hình lỗi. Gate cuối đọc **outcome** từng bước; bước bắt buộc fail hoặc skipped làm job đỏ. Upload artifact thành công không biến CI lỗi thành CI xanh.

## 1. Code lỗi → CI đỏ → chặn phát hành

`npm run scenario:bug` đổi phép trừ thành phép cộng. 100.000đ giảm 10% thành 110.000đ: HTTP có thể vẫn 200 nhưng nghiệp vụ sai. Unit, HTTP integration và browser test yêu cầu 90.000đ nên phải phát hiện lỗi.

Push `develop` để kiểm chứng cả native staging build; hoặc `demo/ci-*` khi chỉ cần quay CI. Khi CI đỏ, `deploy_staging` bị skipped. Native build cũng bị chặn bởi kiểm tra trước deploy hoặc gate không nhận job CI thành công.

Nếu đã có staging, đối chiếu SHA/version trước và sau để chứng minh bản lỗi không thay thế nó. Nếu chưa từng phát hành, nói rõ chưa có bản live để so sánh.

## 2. Sửa lỗi → staging thật

`npm run scenario:fix`, commit và push `develop`. Cloudflare chờ **job `ci`**, không chờ toàn workflow vì job `deploy_staging` đang quan sát chính native deployment. Chờ cả hai toàn workflow sẽ tạo vòng chờ.

Observer yêu cầu HTTPS trả đúng environment, SHA, phép tính và Cloudflare version UUID; sau đó quay browser trên URL staging. Cả `ci` và `deploy_staging` phải xanh.

- `ci-evidence-<run>-<attempt>`: audit, test, workerd HTTP, video local.
- `staging-evidence-<run>-<attempt>`: HTTPS observation, smoke, video staging.
- `staging-release-<run>-<attempt>`: metadata xác minh promotion.

## 3. Đưa đúng source lên production

Sau staging xanh, fast-forward `main` tới **chính full SHA đó**, không force-push. Nếu repository yêu cầu pull request, thực hiện review; commit kết quả phải qua staging trước khi phát hành.

`verify_release` kiểm tra đúng workflow/run/commit trên develop, hai job staging xanh, artifact đúng run và staging hiện vẫn khỏe. Environment `production` đặt ở job này; Required reviewers, nếu được cấu hình, chặn ngay trước native deploy.

Native production kiểm tra độc lập job `verify_release`, staging cùng SHA, live smoke và branch head rồi gọi Wrangler. `deploy_production` phía GitHub chỉ quan sát HTTPS và quay video.

Đây là cùng **source SHA và lockfile** được build lại cho hai môi trường. Không gọi là chuyển nguyên binary: demo chưa dùng một artifact triển khai bất biến chung.

## 4. Quay 503 và rollback thật

Đường diễn tập chính dùng Cloudflare API/plugin trong phạm vi chủ tài khoản đã duyệt:

1. Xác minh production khỏe, đúng SHA, version tốt nhận 100% traffic; lưu baseline.
2. Tạo version cùng source/assets với `DEMO_INCIDENT=quote-unavailable`.
3. Quan sát health và quote thật trả 503; ghi version lỗi và thời điểm.
4. Chạy workflow recovery; chờ bước **Recovery recorder observed real HTTP 503** hoàn tất.
5. Kiểm tra Worker vẫn ở version lỗi dự kiến, tạo deployment 100% về **version tốt đã lưu**.
6. Cùng browser context chờ health 200, tính lại và xác nhận 90.000đ; đối chiếu version với baseline.

Workflow quay không có quyền deploy. Khởi động bằng nhánh `demo/record-<ten>` từ source đã kiểm chứng, với `.seminar/recording.json`:

```json
{
  "state": "recovery",
  "releaseSha": "FULL_40_CHARACTER_VERIFIED_SOURCE_SHA",
  "environment": "production"
}
```

`state` là `healthy`, `incident` hoặc `recovery`. Chỉ hai URL Worker demo được phép. Workflow đọc manifest tại commit của push, xác minh release thuộc lịch sử nhánh tương ứng, lấy script điều khiển từ main và source ghi hình bằng full SHA.

Browser chỉ ghi marker sau 503 thật. Bước readiness kết thúc để người điều phối biết lúc rollback; bước tiếp theo giữ tiến trình quay đến khi hoàn tất. Không rollback trước readiness nếu muốn clip có cả lỗi và phục hồi.

Test `incident` xanh nghĩa **đã quan sát đúng sự cố yêu cầu**, không có nghĩa dịch vụ khỏe. Recovery chỉ đạt sau 503 → 200 và phép tính đúng. Không gắn nhãn khôi phục thành công chỉ dựa vào lệnh deploy.

## Đường tùy chọn có secrets

`incident.yml` và `rollback.yml` chỉ nhận `workflow_dispatch` từ main. Đây là đường cho người chủ động cấu hình `CLOUDFLARE_API_TOKEN` và `CLOUDFLARE_ACCOUNT_ID` ở GitHub; demo dùng native Builds không cần. Nhánh `demo/production-*` không còn kích hoạt thay đổi Worker.

## Giới hạn cần nói đúng

- Rollback đổi version nhận traffic; không sửa source Git, schema hoặc dữ liệu bên ngoài.
- Demo không có database. Sản phẩm có dữ liệu cần kế hoạch migration và tương thích.
- Health check là tín hiệu vận hành. Analytics hành vi trả lời người dùng làm gì; không thay assertion nghiệp vụ hoặc health check.
- Workers Logs/health/video không chứng minh đã cài Firebase Analytics hoặc Crashlytics.
- Clip biên tập có thể giữ khung hình hoặc ghép ảnh CI thật; phải mô tả đúng, không gọi ảnh CI là video thao tác liên tục.

Xem [RECORDINGS.md](RECORDINGS.md) để lấy artifact, kiểm tra hash và chuyển WebM sang MP4 cho slide.
