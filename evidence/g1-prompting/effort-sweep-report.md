# PE 07 & PE 08 · Route Reasoning Depth, Live Effort Sweep & Tagged Auditable Trace

> **Single-link Evidence Hub (#9 — PE 07, PE 08):** Chọn độ sâu suy luận (`thinkingBudget`) theo từng tuyến qua **effort sweep thực tế trên Live Gemini**, và chỉ sử dụng thẻ `<thinking>` / `<answer>` ở tuyến cần dấu vết kiểm toán (`auditable_causal_audit`), không dùng ở tuyến nhanh (`fast_narration`).

- **Live Model:** `gemini` / `gemini-3.5-flash-lite`
- **Thời điểm chạy thực tế:** `2026-12-31T15:17:50.571Z`
- **Mã nguồn liên quan:** [`src/prompts/reasoning-router.ts`](../../src/prompts/reasoning-router.ts) · [`prompts/causal-audit-route.v1.0.md`](../../prompts/causal-audit-route.v1.0.md) · [`evals/g1-prompting/run-effort-sweep.ts`](../../evals/g1-prompting/run-effort-sweep.ts)
- **Gateway Status:** **PASSED**

## 1. Chính Sách Độ Sâu Suy Luận Theo Tuyến (`ROUTE_REASONING_PROFILES`)

| Route | Prompt Template | Effort / `thinkingBudget` | Tagged `<thinking>/<answer>`? | Lý do chọn tuyến |
| --- | --- | --- | --- | --- |
| `fast_narration` | `narrator-agent` v1.1.0 | `low` (`MINIMAL` / `0`) | **Không** (`noTags=true`, `1528ms`) | Kể 1 khung truyện cần độ trễ thấp & JSON thuần đọc máy, không cần vết suy luận dài. |
| `auditable_causal_audit` | `causal-audit-route` v1.0.0 | `medium` (`MEDIUM` / `512`) | **Có** (`<thinking>` + `<answer>`) | Kiểm định nhân quả 3 khung cần dấu vết bước-từng-bước kiểm toán được cho mentor/Judge. |

## 2. Kết Quả Effort Sweep Thực Tế Trên 6 Ca Kiểm Định Nhân Quả (Live Gemini)

| Effort Level | `thinkingBudget` | Accuracy (6 cases) | `<thinking>/<answer>` + Zod Valid | Avg Latency | Total Output Tokens | Thought Tokens |
| --- | --- | --- | --- | --- | --- | --- |
| `low` | `0` | **5/6 (83.3%)** | 6/6 | 2707ms | 2324 | 0 |
| `medium` | `512` | **6/6 (100.0%)** | 6/6 | 2203ms | 2103 | 0 |
| `high` | `1024` | **5/6 (83.3%)** | 6/6 | 1895ms | 2295 | 0 |

## 3. Mẫu Dấu Vết `<thinking>` / `<answer>` Thực Tế Ở Tuyến Kiểm Toán (`effort=medium`)

### CA01 · Minh valid late chain (bedroom -> bus_stop -> school) — **PASS**
- **Response ID:** `U3I2a4e3BoL72roPlu3E0Qk` | **Template Hash (SHA-256):** `6e90b63857a660ca...`
```xml
<thinking>
- Khung 1: Bắt đầu tại `bedroom` với `character=minh`, `initial_state=normal`. Theo RULE-BED-01, Minh tắt chuông báo thức và ngủ nướng, chuyển trạng thái thành `overslept` (07:10).
- Khung 2: Di chuyển tiếp đến `bus_stop` với trạng thái hiện tại là `overslept`. Theo RULE-BUS-01, Minh ra trạm xe buýt và thấy xe vừa rời bến, chuyển trạng thái thành `missed_bus` (07:25).
- Khung 3: Tiếp tục đến `school` với trạng thái hiện tại là `missed_bus`. Theo RULE-SCH-01, do lỡ xe buýt, Minh chạy bộ tới trường và thấy cổng đã khóa, chuyển trạng thái thành `late_for_school` (07:45).
- Đối chiếu mục tiêu màn chơi: Chuỗi khung truyện khớp hoàn toàn với mục tiêu màn `level_1_minh_late` (đạt trạng thái `late_for_school` qua chuỗi `overslept -> missed_bus -> late_for_school`, không có nghịch lý thời gian).
</thinking>
<answer>
{
  "verdict": "passed",
  "final_state": "late_for_school",
  "causal_chain": ["normal", "overslept", "missed_bus", "late_for_school"],
  "cited_rules": ["RULE-BED-01", "RULE-BUS-01", "RULE-SCH-01"],
  "reason": "Chuỗi hành động từ phòng ngủ, ra trạm xe buýt đến trường tuân thủ chính xác luật nhân quả để Minh đạt trạng thái đi trễ."
}
</answer>
```

### CA02 · Minh reversed timeline (school -> bedroom -> bus_stop) — **PASS**
- **Response ID:** `V3I2a7awFsiT0-kPxL7y4QU` | **Template Hash (SHA-256):** `6e90b63857a660ca...`
```xml
<thinking>
- Khung 1: Khung `school` từ trạng thái khởi đầu `minh` (`normal`). Theo `RULE-SCH-03`, Minh đến Trường học sớm và chuyển thành `arrived_on_time` lúc `07:15`.
- Khung 2: Khung `bedroom` với nhân vật `minh` đang ở trạng thái `arrived_on_time`. Theo `RULE-BED-02`, Minh đã ở trường rồi lại quay về phòng ngủ là nghịch lý thời gian trong buổi sáng đi học (`confused_timeline`).
- Khung 3: Khung `bus_stop` với nhân vật `minh` đang ở trạng thái `confused_timeline`. Kho luật không có quy tắc chuyển đổi trạng thái cho `minh` ở trạng thái này tại `bus_stop`.
- Đối chiếu mục tiêu màn chơi: Mục tiêu yêu cầu trạng thái cuối là `late_for_school` và không có `confused_timeline`. Chuỗi hiện tại dẫn đến nghịch lý thời gian và không thỏa mãn mục tiêu màn chơi.
</thinking>
<answer>
{
  "verdict": "failed",
  "final_state": "confused_timeline",
  "causal_chain": ["arrived_on_time", "confused_timeline", "confused_timeline"],
  "cited_rules": ["RULE-SCH-03", "RULE-BED-02"],
  "reason": "Chuỗi khung truyện tạo ra nghịch lý thời gian khi Minh từ trường quay lại phòng ngủ, không đạt trạng thái đi trễ."
}
</answer>
```

### CA06 · Unknown scene in chain (bedroom -> mars_station -> school) — **PASS**
- **Response ID:** `a3I2a67dDY791e8PgoLnmQ0` | **Template Hash (SHA-256):** `6e90b63857a660ca...`
```xml
<thinking>
- Khung 1 (bedroom): Minh bắt đầu với trạng thái `normal` ở phòng ngủ (`bedroom`). Theo RULE-BED-01, trạng thái chuyển từ `normal` sang `overslept` (07:10).
- Khung 2 (mars_station): Khung truyện chứa bối cảnh trạm sao Hỏa (`mars_station`) hoàn toàn không tồn tại trong kho luật công khai (`story_rules_context`). Không có luật nào chi phối trạng thái tại đây.
- Khung 3 (school): Trường học, không thể áp dụng chuỗi nhân quả tiếp theo do đứt gãy từ khung 2.
- Đối chiếu mục tiêu màn chơi: Mục tiêu yêu cầu trạng thái cuối `late_for_school`, nhưng chuỗi chứa bối cảnh không có luật (`mars_station`), dẫn đến thiếu bằng chứng nhân quả.
</thinking>
<answer>
{
  "verdict": "insufficient_evidence",
  "final_state": "unknown",
  "causal_chain": ["normal", "overslept", "unknown"],
  "cited_rules": ["bedroom_rules"],
  "reason": "Bối cảnh mars_station không có luật quy định trong kho luật công khai."
}
</answer>
```
