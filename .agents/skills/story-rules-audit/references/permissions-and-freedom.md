# Bảng Quyền & Mức Độ Tự Do — `story-rules-audit` (S05)

## 1. Bảng Quyền (Dùng quyền nào — Vì sao cần / Vì sao từ chối)

| Công cụ / Quyền (Tool / Permission) | Trạng thái | Phạm vi áp dụng (Scope) | Vì sao cần / Lý do từ chối (Why Needed / Rationale) |
| --- | --- | --- | --- |
| `read_file` trên `data/story_rules/*.txt` (`public`) | **ALLOW (Cho phép)** | Chỉ đọc (read-only) các file luật có `access_level: public` (`bedroom_rules`, `bus_stop_rules`, `school_rules`, `library_rules`) | Cần đọc header YAML và các quy tắc `RULE-*` thực tế để xác minh tính nhất quán trạng thái mà không đoán mò. |
| `run_script` chạy `scripts/validate-story-rules.ts` | **ALLOW (Cho phép)** | Chỉ chạy cục bộ trên thư mục con thuộc `data/story_rules/`; chỉ trả JSON `stdout`/`stderr` vào context | Cần kiểm tra cú pháp metadata & trích xuất luật chuyển trạng thái một cách xác định 100%, chống hallucination. |
| `read_file` trên `references/` & `assets/` của skill | **ALLOW (Cho phép)** | Chỉ đọc sâu tối đa 1 cấp trong thư mục skill | Cần nạp bảng quyền khi cần giải thích phân quyền và nạp template chuẩn để xuất báo cáo đồng nhất. |
| Đọc nội dung `judge_only` trong audit công khai | **DENY (Từ chối)** | `judge_rubric_secret.txt` khi `callerRole="player"` | Ngăn rò rỉ đáp án/rubric chấm điểm nội bộ của Judge Agent ra phía người chơi (chỉ kiểm tra tính hợp lệ header, ẩn nội dung). |
| Đọc ngoài `data/story_rules/` (path traversal, `.env`, `prompts/`) | **DENY (Từ chối)** | Bị chặn cứng bằng code (`SECURITY_DENIED`) trong `validate-story-rules.ts` | Giảm thiểu bề mặt tấn công; skill kiểm định luật kể chuyện không cần truy cập cấu hình hay mã nguồn. |
| Ghi / Xóa file (`write_file`, `delete_file`, `rm`) | **DENY (Từ chối)** | Không cấp trong `allowed-tools` | Ngăn phá hỏng hoặc chỉnh sửa trái phép kho luật `data/story_rules/` trong quá trình audit. |
| Truy cập mạng / Outbound HTTP (`curl`, `fetch`) | **DENY (Từ chối)** | Không cấp quyền mạng | Cắt đứt kênh gửi dữ liệu ra ngoài (phá vỡ *lethal trifecta*). |

---

## 2. Thiết Kế Mức Độ Tự Do Theo Rủi Ro (Degree of Freedom)

| Bước trong quy trình | Mức độ tự do | Lý do chọn mức này |
| --- | --- | --- |
| Chạy `scripts/validate-story-rules.ts` kiểm tra metadata & phân quyền | **Low (Thấp — chạy đúng script, không sai lệch)** | Chốt chặn an toàn và tính toàn vẹn kho luật; không cho phép LLM tự suy diễn bỏ sót lỗi header hay làm lộ rubric của Judge. |
| Điền báo cáo theo `assets/audit-report-template.md` | **Medium (Trung bình — khung cố định + điền tham số)** | Đảm bảo cấu trúc báo cáo audit đồng nhất giữa mọi lần chạy. |
| Gợi ý cân bằng luật giữa các màn chơi | **High (Cao — hướng dẫn bằng văn xuôi)** | Cần phán đoán thiết kế game, nhưng chỉ dựa trên các mã `RULE-*` đã xác thực. |
