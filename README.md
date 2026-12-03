# IE104 Release Lab

Demo seminar: kiểm thử, GitHub Actions, Cloudflare Workers, staging, production và xử lý sự cố.

## Mục tiêu

Ứng dụng báo giá học phí dùng quy tắc dễ kiểm chứng: **100.000đ giảm 10% phải còn 90.000đ**.

Các tình huống của demo:

1. Lỗi phép tính làm CI đỏ; bước deploy không được chạy.
2. Sửa lỗi, kiểm thử xanh; phát hành lên staging và kiểm tra HTTP thật.
3. Đưa đúng commit đã kiểm tra lên production demo.
4. Cấu hình sự cố có kiểm soát làm dịch vụ trả HTTP 503.
5. Khôi phục đúng Cloudflare version đã biết tốt và xác nhận HTTP 200.

## Trạng thái chuẩn bị

Repo này được khởi tạo cho demo theo yêu cầu của chủ tài khoản. Mã ứng dụng, kiểm thử và workflow đang được đưa lên. Kết quả chạy CI, URL staging/production và video sẽ được ghi lại từ lần chạy thực tế; README này chưa xác nhận rằng đã triển khai Cloudflare.

## Kết nối Cloudflare

Workflow sử dụng hai GitHub Actions secrets: `CLOUDFLARE_ACCOUNT_ID` và `CLOUDFLARE_API_TOKEN`. Không đưa giá trị token vào source code, commit hoặc nội dung chat. Token cần quyền deploy các Worker demo trong đúng tài khoản Cloudflare.

Các Worker phục vụ seminar là môi trường riêng, không chứa dữ liệu người dùng thật.
