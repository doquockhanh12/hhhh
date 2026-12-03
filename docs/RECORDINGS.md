# Video thao tác thật và bằng chứng E2E

Các video trong quy trình này ghi lại trình duyệt mở ứng dụng và gọi API thật. Bộ test không mock route, không đổi DOM để giả trạng thái triển khai và không tạo điểm CI bằng giao diện. Playwright Test được pin ở `1.65.2`, cấu hình `video: { mode: 'on', size: { width: 1600, height: 900 } }`.

## Runtime của từng loại kiểm chứng

| Phần | Runtime và ý nghĩa |
| --- | --- |
| `npm test` | Node kiểm tra nghiệp vụ, Worker Request/Response và gate phát hành; không mở cổng HTTP |
| `npm run test:integration` | GitHub CI/máy cá nhân khởi động Wrangler local và gửi HTTP thật tới workerd, kiểm tra cả static asset và API |
| `npm run record:e2e` không có `BASE_URL` | GitHub CI/máy cá nhân khởi động `dev:workers`, mở Chromium thật, kiểm tra và quay ứng dụng local trên workerd |
| `npm run record:e2e` có `BASE_URL` | Chromium truy cập deployment thực tế tại URL được cung cấp, không khởi động server local |
| Managed preview bằng `npm run dev` | Node adapter gọi chính Worker.fetch; dùng CUA để xem và thao tác. Không phải runtime workerd và không phải kết quả triển khai Cloudflare |

Trong workspace managed, config và các script ngăn chạy Playwright browser hoặc server integration riêng. `playwright test --list` chỉ liệt kê test, không mở server/browser. Video thật được tạo từ lượt chạy GitHub Actions hoặc máy riêng phù hợp.

## Hợp đồng cho workflow

Chuẩn bị sau `npm ci`:

```bash
npx playwright install --with-deps chromium
```

Các biến:

| Biến | Giá trị |
| --- | --- |
| `BASE_URL` | Origin deployment, ví dụ Worker staging hoặc production. Bỏ qua khi test workerd local trong CI |
| `EXPECTED_ENVIRONMENT` | `local`, `staging` hoặc `production` |
| `EXPECTED_RELEASE_ID` | SHA/release đúng cần xác nhận, là bản tốt cuối cùng trong kịch bản recovery |
| `EXPECTED_STATE` | `healthy`, `incident` hoặc `recovery` |
| `EXPECTED_INCIDENT_RELEASE_ID` | Tùy chọn, release cần nhìn thấy trước rollback |
| `RECOVERY_TIMEOUT_MS` | Thời gian tối đa chờ phục hồi thật, mặc định 180.000 ms |
| `RECORDING_PAUSE_MS` | Khoảng dừng ngắn để người xem đọc kết quả thật, mặc định 1.200 ms |

Lệnh quay chờ đến khi test kết thúc và video được hoàn tất:

```bash
npm run record:e2e
```

`EXPECTED_STATE=healthy` chạy hai màn: báo giá đúng/nhận diện release và đầu vào 101% bị chặn rồi 100% trả 0. Nếu code có lỗi cộng thay vì trừ, test vẫn để kết quả sai thật hiện trên màn hình một lúc rồi fail assertion. Video được giữ lại, exit code vẫn là thất bại.

`EXPECTED_STATE=incident` xác nhận health và quote trả 503, chụp lại bằng video và JSON thật. Đây là test kỳ vọng sự cố có kiểm soát, không phải chứng nhận ứng dụng đang khỏe.

## Một video liên tục từ sự cố đến phục hồi

Với `EXPECTED_STATE=recovery`, test mở deployment khi đang 503, gọi báo giá thật và nhìn thấy lỗi. Sau đó nó ghi:

```text
evidence/e2e/recovery-observed-incident.json
```

Workflow chỉ báo sẵn sàng cho người điều phối rollback sau khi marker này tồn tại. Marker chứa timestamp, URL, HTTP 503, release ID và request ID đã quan sát. Script xóa marker cũ trước một lần quay recovery để tránh dùng nhầm bằng chứng.

Test giữ nguyên browser context, theo dõi health qua HTTP thật và chờ bản có `EXPECTED_RELEASE_ID` trả 200/`ok`. Nó tiếp tục bấm tính học phí và yêu cầu 90.000 đồng. Nếu chưa phục hồi, test hết thời gian và fail. Bộ test không đổi biến trên server hoặc tự thực hiện rollback; trong luồng native, người điều phối dùng Cloudflare plugin/API để khôi phục version đã lưu sau tín hiệu readiness.

## Giữ bằng chứng kể cả khi CI đỏ

Thực thi các bước test với cơ chế lưu kết quả thất bại, chạy E2E để thu video rồi upload artifacts bằng `if: always()`. Một quality gate cuối phải kiểm tra **outcome thực** của từng bước bắt buộc. Ghi hình hoặc tải artifact thành công không được biến unit/integration/E2E lỗi thành CI xanh và không được cho phép deploy.

Những thư mục cần upload:

```text
test-results/
playwright-report/
evidence/
```

- `test-results/**/video.webm`: video thực của từng test đã chạy.
- `test-results/**/trace.zip`: trace thao tác, request và assertion.
- `playwright-report/`: báo cáo HTML.
- `evidence/e2e/playwright-results.json`: kết quả test máy đọc được.
- `evidence/e2e/video-manifest.json`: file video, dung lượng, SHA-256, exit code, GitHub run ID và attempt khi có.
- `evidence/e2e/*.json`: các phản hồi API quan sát được trong từng kịch bản.
- `evidence/integration/results.json`: kết quả HTTP thật trên workerd local trong CI.

Playwright ghi xong video khi browser context đóng. Wrapper chỉ lập manifest sau khi tiến trình Playwright đã thoát. File video tồn tại không tự chứng minh test thành công: cần đọc exit code và báo cáo.

## Tải video và đưa vào slide

Sau lượt chạy GitHub đã xác nhận, lấy danh sách artifact của **đúng run và attempt**, tải ZIP rồi giải nén. Có thể dùng GitHub connector `fetch_workflow_run_artifacts` và `download_workflow_artifact`, hoặc giao diện Actions của repo. Không nhầm artifact từ bản commit khác.

Để chuyển các WebM thật đã tải thành MP4 H.264 phù hợp nhúng slide:

```bash
npm run export:videos -- --input PATH_TO_DOWNLOADED_TEST_RESULTS --output PATH_TO_MP4_OUTPUT
```

Lệnh này cần FFmpeg. Nó giữ thứ tự khung hình và tốc độ, không thêm trạng thái hoặc dữ liệu giả, tạo `conversion-manifest.json` liên kết hash file gốc và MP4. Đây là đổi định dạng video thật, không phải tạo video từ ảnh minh họa. Bộ quay không thu giọng nói; người thuyết trình có thể nói trực tiếp khi phát clip.

## Nguồn chính thức

- Playwright video recording: https://playwright.dev/docs/videos
- Video lifecycle: https://playwright.dev/docs/api/class-video
- Web server fixture: https://playwright.dev/docs/test-webserver
- Playwright configuration: https://playwright.dev/docs/test-configuration

Nguồn cấu hình và package đã kiểm tra ngày 03/12/2026. File test/config chỉ là phần chuẩn bị cho đến khi có run, video và response thực tế từ môi trường tương ứng.
