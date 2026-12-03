# IE104 Release Lab

Website seminar để nhìn rõ **local → kiểm thử → staging → production**, rồi theo dõi sự cố và khôi phục phiên bản tốt.

Repository: [doquockhanh12/hhhh](https://github.com/doquockhanh12/hhhh).

## Một quy tắc dễ kiểm chứng

**100.000đ giảm 10% phải còn 90.000đ.** Website gọi API thật và hiển thị kết quả, mã HTTP, môi trường, source SHA và request ID nhận từ server. Nhật ký sức khỏe gọi `/api/health` mỗi 5 giây. Khóa học và số tiền là dữ liệu minh họa.

| Môi trường | Nơi chạy | Vai trò |
| --- | --- | --- |
| Local/dev | Node adapter hoặc Wrangler local | Sửa code và kiểm thử sớm |
| Staging | Worker `hhhh-staging`, nhánh `develop` | Kiểm chứng bản sắp phát hành trên Cloudflare |
| Production demo | Worker `hhhh`, nhánh `main` | Chạy bản đã qua staging; quay sự cố và rollback |

URL đích: [staging](https://hhhh-staging.dquockhanh2006.workers.dev) và [production](https://hhhh.dquockhanh2006.workers.dev). Hai Worker riêng, không dùng database. Trạng thái trên giao diện lấy từ API; không có nút đổi giả kết quả CI.

## Chạy local

Yêu cầu Node.js 24 và npm:

```bash
npm ci
npm run dev
```

`dev` là Node HTTP adapter thực thi cùng `Worker.fetch`. Chạy runtime Workers trên máy hỗ trợ bằng `npm run dev:workers`. HTTP integration và video local trong GitHub Actions dùng workerd thật.

```bash
npm run check
npm test
npm run build
npm run scenario:bug
npm test
npm run scenario:fix
npm test
```

`scenario:bug` đổi phép trừ thành phép cộng trong module dùng chung: kết quả thành 110.000đ và test phải đỏ. `scenario:fix` khôi phục quy tắc đúng.

## GitHub kiểm tra, Cloudflare phát hành

1. Push `develop`: GitHub chạy audit dependency, cú pháp, unit/handler, build, HTTP integration, E2E có video và kiểm tra bundle.
2. Cloudflare Builds chờ job `ci` thành công cho **đúng SHA**, rồi deploy `hhhh-staging`.
3. Job `deploy_staging` chờ URL thật đúng môi trường/SHA/version, chạy smoke và quay trình duyệt. Toàn workflow xanh mới đủ bằng chứng staging.
4. Fast-forward `main` tới chính SHA đã qua staging. Job `verify_release` kiểm tra run, artifact và staging đang hoạt động; native production build chờ job này trước khi deploy.
5. Job `deploy_production` kiểm tra HTTPS và quay video production thật. Lệnh deploy thành công chưa tự chứng minh chức năng đúng.

Cloudflare giữ build token trong kết nối Builds. **Luồng chính không yêu cầu Cloudflare secrets trong GitHub.** Đặt lệnh build/deploy và tắt Preview Builds theo [NATIVE-BUILDS.md](docs/NATIVE-BUILDS.md) trước khi đưa source lên nhánh được theo dõi.

Nếu cấu hình Required reviewers cho environment `production`, vị trí chờ duyệt là job `verify_release`, trước native deploy. Tên environment tự nó không tạo người duyệt. Lỗi, timeout hoặc kết quả không xác minh được đều chặn phát hành.

## Sự cố và video

Lưu version UUID đang khỏe, tạo lỗi cấu hình `DEMO_INCIDENT=quote-unavailable` trên Worker demo, quan sát HTTP 503, rồi chuyển về version tốt đã lưu. Workflow `recording.yml` chỉ quay thao tác và phản hồi HTTP; thao tác Cloudflare được thực hiện riêng trong phạm vi chủ tài khoản cho phép.

Artifact GitHub giữ log, HTTP response, run/commit, trace và video cả ca thành công lẫn thất bại. Video recovery giữ cùng browser context từ 503 đến 200. Xem [quy trình CI/CD](docs/CI-CD.md) và [hướng dẫn video](docs/RECORDINGS.md).

Hai workflow `incident.yml` và `rollback.yml` là tùy chọn dispatch thủ công cho người tự cấu hình Cloudflare secrets; không phải đường quay demo dùng kết nối Builds hiện tại.

Rollback phục hồi version Worker, không hoàn tác database hay source Git. Demo minh họa monitoring bằng HTTP và Workers Logs; không tuyên bố đã tích hợp Firebase Analytics hoặc Crashlytics.

## Tài liệu

- [Mô tả ứng dụng](README_TECHNICAL.md)
- [Native Builds và gate của đúng commit](docs/NATIVE-BUILDS.md)
- [Cloudflare Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [Wrangler environments với Builds](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/)
- [Rollback Worker](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
- [Playwright video](https://playwright.dev/docs/videos)
