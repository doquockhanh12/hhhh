# CI/CD thật cho seminar IE104

## Mục tiêu và trạng thái bằng chứng

Dự án dùng giao diện HTML/CSS/JavaScript và một Cloudflare Worker để tính học phí minh họa. Không có tài khoản khách hàng, thanh toán hoặc cơ sở dữ liệu. `100000` đồng, giảm `10%`, phải trả `90000`. Bộ kiểm thử dùng kết quả kỳ vọng độc lập để bắt lỗi ngay cả khi trình duyệt và server cùng dùng một công thức sai.

Các workflow này tạo kiểm thử, deployment và video thật khi chạy trong repository đã được người dùng chọn. Việc có file YAML hoặc video manifest trong mã nguồn chưa chứng minh một run đã thành công. Khi trình bày, dùng URL run, SHA, Cloudflare version ID và các phản hồi HTTP trong artifact của chính run đó.

Repository được người dùng chọn cho lần chuẩn bị này: `doquockhanh12/hhhh`. Các lệnh Git dưới đây chỉ áp dụng cho bản clone của repository đó. Tài liệu không tự push hoặc deploy.

## Ba môi trường

| Môi trường | Cách chạy | Tài nguyên |
| --- | --- | --- |
| Local | `npm run dev:workers` trên máy cá nhân/runner GitHub | `workerd` local, `ENVIRONMENT=local` |
| Staging | Push `develop`, CI phải xanh | Worker `ie104-seminar-staging` |
| Production demo | Đưa đúng SHA đã xanh trên staging lên `main`, hoặc dispatch bản đã kiểm chứng | Worker `ie104-seminar-production` |

`npm run dev` còn có Node HTTP adapter phục vụ preview trong môi trường managed không cho `workerd` liệt kê giao diện mạng. Adapter này không được dùng làm bằng chứng Worker thực. Workflow integration và browser E2E local gọi Wrangler/workerd thật.

Wrangler pin `4.170.0`; Node trong CI là `24`. `assets` kế thừa cấu hình top-level. `vars` được khai báo riêng cho từng môi trường. Không đưa API token vào `vars`, source, URL hoặc video. CLI truyền release SHA thực vào `RELEASE_ID`; `unreleased` trong cấu hình nguồn không được coi là một bản đã phát hành.

## Thiết lập tối thiểu

Trong repository GitHub, thêm hai Actions secrets:

| Secret | Giá trị |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Account chứa hai Worker demo |
| `CLOUDFLARE_API_TOKEN` | Token có quyền triển khai các Worker demo |

Repository secrets dùng được ngay cho demo nhỏ. Khi muốn tách quyền, tạo environment secrets cùng tên riêng trong `staging` và `production`; environment secret tương ứng sẽ được dùng tại job deploy. Không cần thêm token GitHub riêng: workflow sử dụng `github.token` với `contents: read`, và chỉ các workflow xác minh run/artifact mới thêm `actions: read`.

Theo mô hình quyền Cloudflare hiện hành, **Editor cho Worker đã tồn tại** đủ để deploy/rollback. Lần đầu tạo Worker cần **Admin ở phạm vi sản phẩm Workers**. Có thể tạo hai Worker một lần rồi dùng token Editor giới hạn từng Worker. Với tài khoản mới, cần có subdomain `workers.dev` được cấu hình. Không cần domain trả phí hoặc quyền thay route/zone vì demo chỉ dùng hai địa chỉ `workers.dev`.

Không cần khai báo URL bằng tay: helper lấy đúng URL do Wrangler in ra sau deployment, kiểm tra hostname thuộc Worker demo rồi lưu vào release artifact. `STAGING_URL` và `PRODUCTION_URL` là repository variables **tùy chọn**; nếu có, chúng phải trùng URL thực. Hostname không được suy đoán từ tên tài khoản hay account ID.

Tạo GitHub environments `staging` và `production` nếu cần cấu hình bảo vệ. `environment: production` tự nó không tạo bước duyệt. Chỉ gọi đây là “duyệt production” khi đã cấu hình Required reviewers và thực sự xuất hiện thao tác duyệt trong run. Khả năng dùng reviewer phụ thuộc gói/visibility repository. Nếu không có reviewer, hãy nói đúng: “promote có chủ đích sau các điều kiện kiểm chứng”, hoặc “dispatch thủ công”.

Các action được ghim bằng SHA đã kiểm tra qua `git ls-remote` ngày 03/12/2026:

| Action | Ref đã kiểm tra | SHA sử dụng |
| --- | --- | --- |
| checkout | v6 | `d23441a48e516b6c34aea4fa41551a30e30af803` |
| setup-node | v6 | `249970729cb0ef3589644e2896645e5dc5ba9c38` |
| upload-artifact | v7 | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |
| download-artifact | v8 | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |

## Bốn workflow

| File | Trigger | Điều kiện trước khi ảnh hưởng Worker |
| --- | --- | --- |
| `ci-staging.yml` | Push `develop`, push `demo/ci-*`, PR vào main/develop, dispatch | Chỉ push develop mới deploy staging; job `ci` phải thành công |
| `production.yml` | Push main hoặc dispatch từ main | Đúng SHA, run CI/staging thật đã xanh, source thuộc main/develop, artifact đúng run, staging hiện tại vẫn khỏe và đúng SHA |
| `incident.yml` | Push `demo/production-incident` hoặc dispatch từ main | Manifest đúng, production run thật xanh, production hiện tại khỏe/đúng SHA, ghi version tốt trước khi tạo lỗi |
| `rollback.yml` | Push `demo/production-rollback` hoặc dispatch từ main | Run incident có thật, version yêu cầu trùng artifact, Worker vẫn ở đúng incident version, HTTP 503 thật |

Ba workflow ảnh hưởng production dùng chung concurrency group `ie104-seminar-production`, không hủy thao tác đang chạy giữa chừng. Chờ một tình huống hoàn tất trước khi push tình huống kế tiếp; không dùng hàng đợi workflow như một thứ tự chạy được bảo đảm.

### CI đỏ vẫn có video, nhưng không được deploy

Job `ci` chạy:

1. Cài dependency từ lockfile.
2. Kiểm tra cú pháp/source và file bắt buộc; đây không phải một bộ ESLint tùy biến.
3. Unit và Worker handler tests.
4. Build static assets.
5. HTTP integration qua `workerd` local thật.
6. Chromium E2E thật, `video: on`, không route mock.
7. `wrangler deploy --dry-run --env staging` để kiểm tra bundle.
8. **Quality gate cuối** kiểm tra `step.outcome` của tất cả các bước bắt buộc.

Unit/HTTP/E2E có `continue-on-error` chỉ để tiếp tục thu bằng chứng lỗi trên giao diện. Gate cuối dùng **outcome**, không dùng conclusion đã được `continue-on-error` chuyển đổi: bất kỳ bước nào fail hoặc skipped đều làm job đỏ. `deploy_staging` dùng `needs: ci`, không có `always()`, nên bị skipped. Các bước upload artifact dùng `always()` để giữ lại bằng chứng thất bại.

## Kịch bản 1 — CI đỏ và deploy bị chặn

Trên develop hoặc nhánh riêng như `demo/ci-red`:

```bash
npm ci
npm run scenario:bug
npm test
```

Lệnh bug đổi phép trừ thành phép cộng trong hàm đã nhận diện. Kết quả sai là `110000`. Commit/push **thay đổi source thật** rồi mở run mới. Không sửa expected result trong test để làm xanh.

Trình chiếu: assertion `90000` thất bại; HTTP/E2E cũng phát hiện; video cho thấy giao diện của bản lỗi; quality gate đỏ; job staging skipped. Nếu một bản đã chạy trước đó, mở live staging để chứng minh SHA/version không đổi. Nếu chưa từng deploy, nói rõ chưa có bản live để so sánh.

## Kịch bản 2 — sửa lỗi, staging xanh

```bash
npm run scenario:fix
npm test
```

Commit/push source đã sửa lên `develop`. Chờ **toàn bộ run** `CI and staging` xanh, gồm deployment, smoke HTTPS và browser recording của staging. Ghi lại full SHA và run ID.

Smoke thật kiểm tra health, kết quả quote, môn IE104, môi trường và release. Helper lưu mọi lần thử lại trong thời gian chờ propagation; nó không biến lỗi thành điểm số hay số liệu giả.

Artifact quan trọng:

- `ci-evidence-<run>-<attempt>`: check/unit/HTTP/E2E/dry-run, quality gate và video local.
- `staging-evidence-<run>-<attempt>`: log deploy, smoke HTTPS, version ID và video trên staging.
- `staging-release-<run>-<attempt>`: JSON nhỏ có URL, SHA, version và kết quả smoke để kiểm chứng promotion.

## Kịch bản 3 — đưa đúng SHA lên production

Cách phù hợp khi công cụ tích hợp có thể cập nhật Git ref nhưng không có API `workflow_dispatch`: sau khi staging xanh, fast-forward `main` tới **chính SHA đó**.

```bash
git switch main
git merge --ff-only develop
git push origin main
```

Phải kiểm tra remote, branch protection và full SHA trước khi thực hiện. Không force-push. Nếu main không thể fast-forward, dùng luồng review/merge của repository rồi dispatch **SHA candidate đã thử**, với điều kiện candidate đã nằm trong lịch sử main và develop. Không giả định merge commit mới bằng SHA đã kiểm thử trên staging.

Workflow production tự tìm run `ci-staging.yml` thành công đúng SHA trên develop. Run phải có cả `ci` và `deploy_staging` thành công. Sau đó tải release metadata từ đúng run/attempt và gọi staging hiện tại để xác nhận SHA/health. Một initial main/bootstrap chưa có staging run đúng SHA sẽ **dừng ở gate**, không deploy.

Job deploy chỉ bắt đầu sau job xác minh và environment gate nếu có. Nó kiểm chứng lại khi qua gate, checkout candidate bằng full SHA, cài dependency/build/test lại rồi deploy. URL production cũng được lấy từ output thật của Wrangler. Artifact `production-release-<run>-<attempt>` lưu SHA, Cloudflare version ID và URL được quan sát; video nằm trong `production-evidence-<run>-<attempt>`.

Đây là cùng **source SHA và lockfile** đã được thử; pipeline rebuild trên runner production. Không gọi đây là “promote nguyên binary” vì chưa đóng gói một bundle duy nhất để chuyển giữa hai môi trường.

## Kịch bản 4 — sự cố có chủ đích trên production demo

Lấy SHA và ID của production run vừa xanh. Tạo commit trên đúng nhánh `demo/production-incident` từ main với file `.seminar/operation.json`:

```json
{
  "operation": "incident",
  "releaseSha": "FULL_40_CHARACTER_HEALTHY_SHA",
  "productionRunId": "ACTUAL_SUCCESSFUL_PRODUCTION_RUN_ID"
}
```

Các chuỗi viết hoa ở trên là chỗ thay dữ liệu, không phải bằng chứng thực. Workflow từ chối SHA/run ID không đúng định dạng. Chỉ push lên repository demo đã chọn.

Workflow đọc manifest tại **SHA của push**, lấy script điều khiển từ main, kiểm chứng production run và live API. Nó ghi version tốt đang nhận 100% traffic, sau đó deploy cùng source SHA với `DEMO_INCIDENT=quote-unavailable`. Đây là một **Worker version khác do thay cấu hình**, không phải một commit code lỗi mới.

API health và quote thật trả 503; recorder ghi trạng thái đó. Bước smoke bình thường thất bại và run phải được đọc là lỗi được phát hiện, không phải test xanh giả. Artifact `known-good-production-<incident-run>-<attempt>` chứa `known-good-production.json`, bao gồm:

- `releaseSha`: source đang dùng.
- `knownGoodVersionId`: version được kiểm tra khỏe trước sự cố.
- `incidentVersionId`: version lỗi thực sự vừa deploy.
- URL, timestamp và run ID nguồn.

Chỉ áp dụng trên Worker `ie104-seminar-production` chuyên cho seminar. Không dùng các workflow này với một website sản xuất đang phục vụ người dùng thật. Phải tiếp tục bước phục hồi ngay sau khi có bằng chứng cần trình chiếu.

## Kịch bản 5 — rollback đúng version và quay liên tục sự phục hồi

Đọc **version ID thực** từ artifact incident vừa hoàn tất. Tạo commit trên nhánh `demo/production-rollback` từ main với `.seminar/operation.json`:

```json
{
  "operation": "rollback",
  "releaseSha": "FULL_40_CHARACTER_HEALTHY_SHA",
  "incidentRunId": "ACTUAL_INCIDENT_RUN_ID",
  "knownGoodVersionId": "ACTUAL_CLOUDFLARE_VERSION_UUID"
}
```

Workflow đối chiếu version được chọn với artifact đúng incident run. Trước khi đổi traffic, nó kiểm tra Worker vẫn ở đúng incident version và endpoint thật đang 503. Nếu có deployment khác xuất hiện, nó dừng để không ghi đè một bản mới.

Recorder mở trang thực, thấy quote/health 503 rồi viết marker nội bộ. Khi marker xuất hiện, helper chạy lệnh rollback có version rõ ràng; cùng browser context tiếp tục chờ health 200 và phép tính `90000`. Nếu recorder hỏng hoặc không tạo marker trong 60 giây, helper vẫn phục hồi version đã được kiểm chứng rồi đánh dấu recording thất bại. Lỗi ghi hình không được giữ website demo ở trạng thái lỗi.

Lệnh Cloudflare thực hiện trong helper có dạng:

```bash
npx wrangler rollback ACTUAL_KNOWN_GOOD_VERSION_UUID \
  --env production \
  --name ie104-seminar-production \
  --message "IE104 restore verified version"
```

`--message` bỏ interactive confirmation trong CI. Sau lệnh, helper kiểm tra Cloudflare đang chạy đúng version cần phục hồi rồi smoke HTTPS lại. Rollback tạo deployment mới dùng version cũ; không tự sửa Git history. Demo không có DB; không suy rộng kết quả này thành rollback dữ liệu KV/D1/R2.

Trong ca này code nguồn vẫn khỏe, lỗi được inject bằng cấu hình nên bản deploy bình thường tiếp theo luôn đặt `DEMO_INCIDENT=none`. Nếu sau seminar muốn minh họa hotfix code thực, tạo issue/commit sửa một lỗi được ghi nhận, bổ sung test hồi quy rồi chạy lại develop → staging → production; không gọi thay cờ incident là một hotfix code.

## Bằng chứng để đưa vào PowerPoint

Đọc thêm `docs/RECORDINGS.md`. Mỗi clip gắn với SHA, run URL, timestamp, trạng thái HTTP và version thật. Browser video của Playwright quay ứng dụng; không gọi đó là video quay dashboard GitHub. Với CI đỏ, ghép clip ứng dụng với log/assertion và ảnh run thật. Không tự vẽ một bảng Actions xanh/đỏ rồi gọi là run thực.

Artifacts giữ 14 ngày trong các workflow này. Tải các clip, manifest và log cần dùng trước khi hết hạn. Workflow thất bại trước khi browser khởi động có thể chưa có video; dùng log thật và nói đúng lý do thay vì tạo clip giả.

## Nguồn chính thức

- [Cloudflare Static Assets](https://developers.cloudflare.com/workers/static-assets/).
- [Wrangler configuration và inheritance](https://developers.cloudflare.com/workers/wrangler/configuration/).
- [Workers environments](https://developers.cloudflare.com/workers/wrangler/environments/).
- [Workers roles và permission](https://developers.cloudflare.com/workers/authorization/workers/).
- [GitHub Actions với Workers](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/).
- [Wrangler commands: deploy, deployments, rollback](https://developers.cloudflare.com/workers/wrangler/commands/workers/).
- [Cloudflare rollback và giới hạn dữ liệu](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).
- [GitHub workflow syntax, needs và permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
- [GitHub deployments và environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments).
- [Playwright video recording](https://playwright.dev/docs/videos).
