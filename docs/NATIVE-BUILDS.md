# GitHub CI và Cloudflare Workers Builds

Đường triển khai này giữ Cloudflare credentials trong Workers Builds. GitHub Actions chạy kiểm thử, quan sát API đã triển khai và quay video E2E. Mã nguồn đã được chuẩn bị; một lần phát hành chỉ được coi là hoàn tất khi có kết quả CI, native build, HTTP và video thực tế tương ứng.

## Hai môi trường

| Môi trường | Worker | Nhánh được build | URL đích |
| --- | --- | --- | --- |
| staging | `hhhh-staging` | `develop` | `https://hhhh-staging.dquockhanh2006.workers.dev` |
| production | `hhhh` | `main` | `https://hhhh.dquockhanh2006.workers.dev` |

Đây là hai Worker riêng. Worker `hhhh` đã được tạo trong tài khoản của chủ repository và được dùng cho production của demo. Không dùng custom domain hoặc tài nguyên dữ liệu chung. Tắt Preview Builds trong cấu hình native của hai Worker để chỉ chạy đúng hai nhánh trên.

Workers Builds lưu kết nối repository, nhánh, build token và lệnh CI. `wrangler.jsonc` lưu cấu hình runtime, asset directory và binding. Giữ Wrangler đã ghim trong `package.json`; không cần chuyển sang CLI khác.

## Cấu hình native build

Repository: `doquockhanh12/hhhh`, repository ID `936473112`. Root directory là `/`.

Build variables:

```text
NODE_VERSION=24
SKIP_DEPENDENCY_INSTALL=1
```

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

Chọn build token hiện có trong cấu hình Workers Builds. UUID của build token là tham chiếu cấu hình, không phải bearer token. Không đưa giá trị token vào repository, tham số dòng lệnh hoặc log. Entry point sử dụng cơ chế xác thực do Workers Builds cung cấp cho Wrangler; Wrangler vẫn phải xác thực thành công với Cloudflare.

Phải cài deploy command có gate trước khi đưa mã ứng dụng lên nhánh được theo dõi. Không để lệnh deploy mặc định chạy song song và bỏ qua gate này.

## Gate thực tế trước khi deploy

`scripts/native-release.mjs` kiểm tra các điều kiện trước khi gọi Wrangler:

1. Đang chạy trong Workers Builds; `WORKERS_CI_COMMIT_SHA` là full SHA và trùng `git HEAD`.
2. Nhánh native là `develop` cho staging hoặc `main` cho production. Worker override, nếu có, phải đúng Worker được phép.
3. Cấu hình project chỉ trỏ tới hai Worker của demo, có static assets đã build và binding version metadata.
4. Wrangler đang cài có đúng phiên bản đã ghim trong `package.json`.
5. Run và job GitHub phải thuộc đúng repository, workflow, push event, branch, SHA và run attempt.
6. Nhánh GitHub vẫn đang ở SHA đã xác minh ngay trước lệnh deploy.

Staging chờ job **`ci`** trong `ci-staging.yml` thành công. Không chờ toàn workflow: job `deploy_staging` phía GitHub là observer đang chờ native deployment, nên chờ toàn workflow sẽ tạo vòng chờ.

Production chờ job **`verify_release`** trong `production.yml` thành công. Job này là vị trí cho environment approval nếu repository đã cấu hình reviewers. Native script còn kiểm tra độc lập rằng workflow staging của cùng SHA đã hoàn tất thành công, cả `ci` và `deploy_staging` xanh, và API staging hiện đang trả lời đúng SHA, đúng phép tính, cùng một Cloudflare version UUID hợp lệ.

GitHub metadata được đọc từ API công khai của chính repository này, không cần chép GitHub token vào Cloudflare. Script giới hạn tối đa 42 request và 12 phút xác minh; khoảng chờ là 10 giây, 20 giây, rồi 30 giây. Khi metadata thiếu, API lỗi, rate limit, timeout, job fail/cancel/skip hoặc SHA khác, script dừng trước Wrangler. Không có đường dự phòng coi lỗi xác minh là thành công.

Sau khi vượt gate, native script gọi bản Wrangler cài trong project với `--env` cụ thể và runtime variables `ENVIRONMENT`, `RELEASE_ID` bằng SHA đã kiểm tra, `DEMO_INCIDENT=none`. Sau deploy, script chạy smoke HTTPS thật và xác minh Cloudflare version UUID từ API.

## GitHub quan sát và quay video

Các job `deploy_staging` và `deploy_production` xác minh deployment do Workers Builds thực hiện. Chúng chờ API đúng môi trường và SHA, chạy smoke và quay E2E thật; chúng không giữ Cloudflare deployment token.

`versionId` trong mỗi API JSON lấy từ `env.CF_VERSION_METADATA.id` khi đây là UUID hợp lệ. Khi binding thiếu hoặc không hợp lệ, giá trị là `null`; server không tự sinh version ID. `requestId` là ID từng request và có ý nghĩa khác.

Binding được khai báo rõ cho từng môi trường:

```json
{
  "version_metadata": {
    "binding": "CF_VERSION_METADATA"
  }
}
```

GitHub observer lưu source SHA, version UUID thật, environment, thời điểm và phản hồi HTTP trong release artifact. `deployedBy` xác định Workers Builds; `observedBy` xác định GitHub Actions. Chỉ xem video artifact có `BASE_URL` của staging/production là video môi trường đó; video local trên runner vẫn là local.

Native build ghi `evidence/native-release.json`, log Wrangler và các smoke response trong filesystem của build. Các dòng status quan trọng cũng xuất hiện trong log Workers Builds. Không mặc định cho rằng filesystem này là artifact bền vững; giữ build ID/log qua Cloudflare và release/video artifact qua GitHub cho bộ bằng chứng seminar.

## Incident và rollback

Gate native bình thường chỉ phát hành cấu hình khỏe mạnh. Drill 503 và rollback dùng thao tác Cloudflare riêng được cho phép trên Worker demo, cùng bản ghi version trước/sau. Workflow quay video chỉ quan sát HTTP và ứng dụng; nó không tự gắn nhãn đã rollback khi chưa thấy response khỏe mạnh thực tế. Việc chuẩn bị workflow hoặc script không chứng minh drill đã chạy.

### Yêu cầu một bản ghi thật

Workflow `recording.yml` chạy khi push một nhánh `demo/record-*`. Tạo nhánh từ `main` đã phát hành, đặt yêu cầu trong `.seminar/recording.json` và dùng full source SHA thật:

```json
{
  "state": "recovery",
  "releaseSha": "FULL_40_CHARACTER_SOURCE_SHA",
  "environment": "production"
}
```

`state` chỉ nhận `healthy`, `incident` hoặc `recovery`; `environment` chỉ nhận `staging` hoặc `production`. Manifest chỉ có ba trường này. Workflow đọc manifest tại đúng commit của push, kiểm tra SHA thuộc lịch sử nhánh môi trường và chỉ truy cập hai URL cố định ở bảng trên. Các script điều khiển được checkout từ `main`; ứng dụng và bài kiểm thử được checkout tại đúng `releaseSha`.

Trước khi quay, observer phải thấy phản hồi HTTP thật có đúng môi trường, SHA và Cloudflare version UUID. Với `healthy`, ứng dụng phải trả health 200 và kết quả học phí đúng. Với `incident` hoặc `recovery`, health và API tính học phí phải trả lỗi 503 thật. Trong drill này, version lỗi và version khỏe mạnh có cùng source SHA, còn Cloudflare version UUID và cờ runtime `DEMO_INCIDENT` khác nhau.

### Tín hiệu cho thao tác rollback bên ngoài

Khi `state` là `recovery`, workflow tách hai bước để trình duyệt tiếp tục quay trong lúc người vận hành khôi phục Worker:

1. Bước **Recovery recorder observed real HTTP 503** (`id: recovery_ready`) chỉ kết thúc thành công khi chính trình duyệt đã thấy lỗi 503 và ghi marker hợp lệ. Log chứa `RECOVERY_RECORDING_READY`; bằng chứng được lưu tại `evidence/recording/ready-for-external-rollback.json`.
2. Khi bước đó thành công và **Await external rollback and finalized recovery video** đang chạy, người vận hành được phép khôi phục đúng version khỏe mạnh đã chụp lại trước drill bằng Cloudflare. Không suy ra đã đến thời điểm rollback chỉ từ trạng thái job đang chạy.
3. Cùng phiên trình duyệt chờ health trở lại 200, SHA đúng và phép tính đúng. Recorder có giới hạn 450 giây, tính từ khi bắt đầu bài kiểm thử recovery. Bước chờ chỉ thành công sau khi bài kiểm thử hoàn tất và video đã đóng ghi.

Workflow này không gọi API triển khai của Cloudflare và không có quyền tự khôi phục Worker. Nếu trình duyệt, pipeline hoặc việc ghi video lỗi, người vận hành vẫn phải khôi phục version khỏe mạnh đã ghi nhận; thất bại khi quay không có nghĩa hệ thống đã được khôi phục. Artifact luôn được thu thập dưới tên `remote-recording-<run_id>-<run_attempt>`, gồm HTTP evidence, log tiến trình, báo cáo kiểm thử và video đã ghi được.

Các workflow `incident.yml` và `rollback.yml` cũ chỉ giữ làm lựa chọn thủ công có credentials riêng; chúng chỉ nhận `workflow_dispatch` và không tham gia đường native Builds/recording ở trên.

## Kiểm tra tại máy phát triển

```sh
npm run check
npm test
```

Không chạy `native-release.mjs` để giả lập Workers Builds bằng cách tự đặt các biến môi trường native. Kiểm thử của gate dùng dữ liệu fixture để kiểm tra các trường hợp từ chối; chúng không gọi GitHub/Cloudflare hoặc deploy. Việc chạy native thật được ghi riêng bằng build ID và kết quả provider.

## Tài liệu chính thức

- [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
- [Wrangler environments with Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/)
- [Build settings API](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/)
- [Build image and dependency installation](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/)
- [Cloudflare version metadata binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/version-metadata/)
- [GitHub workflow run API](https://docs.github.com/en/rest/actions/workflow-runs)
- [GitHub workflow job API](https://docs.github.com/en/rest/actions/workflow-jobs)
