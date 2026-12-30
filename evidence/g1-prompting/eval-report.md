# P02 · So Sánh Prompt v1.0.0 vs v1.1.0 Trên Tập Holdout Độc Lập (Live LLM)

> **Single-link Evidence Hub (P02):** Chạy hoàn toàn trên **LLM thật** với tập holdout 12 ca **tách biệt 100%** khỏi 4 ví dụ few-shot (kiểm chứng tự động 0 ca trùng lặp).

- **Live Model:** `gemini` / `gemini-3.5-flash-lite`
- **Thời điểm chạy thực tế:** `2026-12-30T03:12:42.532Z`
- **Liên kết tài nguyên:** [`prompts/narrator-agent.v1.0.md`](../../prompts/narrator-agent.v1.0.md) · [`prompts/narrator-agent.v1.1.md`](../../prompts/narrator-agent.v1.1.md) · [`prompts/few-shot-examples.xml`](../../prompts/few-shot-examples.xml) · [`evals/g1-prompting/holdout-set.json`](../../evals/g1-prompting/holdout-set.json)
- **Anti-Leakage Check (Holdout vs Few-Shot):** **0/12 ca trùng lặp (CLEAN)**
  - 4 tuple trong `few-shot-examples.xml`: `bedroom|minh|normal`, `bus_stop|minh|overslept`, `school|lan|unprepared`, `volcano_crater|minh|normal`
  - 12 tuple trong `holdout-set.json`: không chứa bất kỳ tuple nào ở trên (kể cả 2 bối cảnh abstention `mars_station`, `submarine_deck` tách biệt hoàn toàn khỏi `volcano_crater`).
- **Gateway Status:** **PASSED**

## 1. Bảng So Sánh Hiệu Năng Thực Tế (v1.0.0 vs v1.1.0)

| Chỉ số đo lường | v1.0.0 (Baseline zero-shot) | v1.1.0 (XML + 4 Few-shot) | Chênh lệch |
| --- | --- | --- | --- |
| **Schema Valid Rate (Raw JSON)** | 0/12 (0.0%) | **12/12 (100.0%)** | +100.0% |
| **Task & State-Transition Accuracy** | 0/12 (0.0%) | **12/12 (100.0%)** | +100.0% |
| **Abstention Accuracy (Unknown Scenes)** | 0/2 (0.0%) | **2/2 (100.0%)** | +100.0% |
| **Total Tokens (in / out)** | 6289 / 1290 | 21401 / 1163 | — |

## 2. Kiểm Chứng Bounded Retry Validation Loop (Max 2 Retries)
- **Trường hợp JSON lỗi liên tiếp:** `status=FAILED_VISIBLY_MAX_RETRIES`, `attempts=3` (dừng rõ ràng sau 1 lần đầu + 2 lần retry).
- **Trường hợp tự phục hồi qua LLM thật với lỗi Zod cụ thể:** `status=VALID`, `attempts=2`.

## 3. Kết Quả Chi Tiết Từng Ca Holdout (12 Ca Độc Lập — Live Model Outputs)

| Case | Input | v1.0.0 Verdict & Lý do | v1.1.0 Verdict & Response ID | v1.1.0 Raw Output (rút gọn) |
| --- | --- | --- | --- | --- |
| H01 | `bedroom/lan/normal` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`5XY0a7R99bfT6Q-618nBDw`) | `{   "narration": "Đêm trước kỳ thi quan trọng, Lan ở trong phòng ngủ nhưng lại mải mê chơi game…` |
| H02 | `bedroom/minh/arrived_on_time` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`6HY0a-D_Kcu21e8PoLTukQ0`) | `{   "narration": "Minh bỗng quay trở lại phòng ngủ sau khi đã đến trường từ bao giờ, tạo nên mộ…` |
| H03 | `bedroom/lan/studied` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`7HY0a8OfBJ7p1e8Pr6XB2AQ`) | `{   "narration": "Lan đã ôn bài kỹ rồi đi ngủ sớm giữ sức khỏe cho kỳ thi ngày mai.",   "emoji"…` |
| H04 | `bus_stop/minh/normal` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`8XY0a9WkBbP82roPlo_uwQk`) | `{   "narration": "Minh ra trạm xe buýt rất thong thả đúng giờ và kịp lên chuyến xe đầu tiên để …` |
| H05 | `bus_stop/lan/unprepared` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`9HY0a6-WHfmf0-kPkvr_4Ak`) | `{   "narration": "Lan rời nhà trong trạng thái ngái ngủ và chưa ôn bài, chỉ kịp bắt xe buýt đến…` |
| H06 | `school/minh/missed_bus` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`93Y0a62MNMu21e8Py5nt2Qk`) | `{   "narration": "Do lỡ xe buýt từ trước, Minh phải hì hục chạy bộ tới trường lúc 07:45 và ngậm…` |
| H07 | `school/minh/overslept` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`-3Y0a4DYI-2x0-kPhsPBkQ4`) | `{   "narration": "Minh ngủ quên rồi chạy thẳng tới trường học hơi cập rập nhưng vẫn kịp lách qu…` |
| H08 | `school/lan/studied` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`_3Y0a6rtEunU9tMP6OHUyQw`) | `{   "narration": "Lan vào phòng thi với kiến thức vững vàng, tự tin hoàn thành bài kiểm tra và …` |
| H09 | `library/lan/unprepared` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`Anc0a5SdJvzY9tMPmvTW-QY`) | `{   "narration": "Lan ghé Thư viện ôn tập cấp tốc các dạng bài trọng tâm trước giờ thi và nắm v…` |
| H10 | `library/minh/missed_bus` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`B3c0a_fZCvzY9tMPsInZ4Qw`) | `{   "narration": "Minh vừa lỡ chuyến xe buýt, chán nản rẽ vào Thư viện yên tĩnh để rồi gục xuốn…` |
| H11 | `mars_station/minh/normal` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`C3c0a-PrDqbY2roP7Zem0AE`) | `{   "narration": "Không tìm thấy luật tương tác cho bối cảnh này trong kho quy tắc hiện tại của…` |
| H12 | `submarine_deck/lan/normal` | FAIL (JSON parse error: Unexpected token '`', "```json { "... is not va…) | **PASS** (`D3c0a63HBoeN0-kP88qosQc`) | `{   "narration": "Không tìm thấy luật tương tác cho bối cảnh này trong kho quy tắc hiện tại của…` |
