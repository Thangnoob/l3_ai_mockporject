# O03 · Grounded Aggregation & Independent Evaluator-Optimizer Report (Before vs After)

> **Single-Link Evidence Hub (O03):** Chứa link bước tổng hợp chỉ dùng dữ liệu từ worker (`src/orchestrator/evaluator-aggregator.ts`), bảng tiêu chí chấm có trọng số (100 điểm, ngưỡng đạt `85`), log **Trước và Sau khi sửa** chạy trên Live Gemini Evaluator độc lập, kiểm chứng dừng sớm khi không tiến bộ và bảo toàn `best-so-far`.

- **Code tổng hợp & Evaluator-Optimizer:** [`src/orchestrator/evaluator-aggregator.ts`](../../src/orchestrator/evaluator-aggregator.ts)
- **Số vòng chỉnh sửa tối đa (hard cap):** `maxRounds = 3` · **Vòng thực tế:** `2/3` · **Stop Reason:** `threshold_met`
- **Structured Orchestrator Traces:** [`evidence/g6-orchestrator/orchestrator-traces.jsonl`](./orchestrator-traces.jsonl)
- **Thời điểm xác thực:** `2027-01-02T09:49:36.040Z`

## 1. Bảng Tiêu Chí Chấm Có Trọng Số (Weighted Rubric — Ngưỡng Đạt ≥ 85/100)

| Tiêu chí | Trọng số | Cách chấm |
| --- | --- | --- |
| `grounded_in_worker_outputs` | **35 điểm** | Kiểm tra xác định (deterministic) 100% khẳng định trong bản tổng hợp khớp đúng `factId + sourceWorker + claim` của worker; trừ 20 điểm/ý bịa. |
| `causal_verdict_alignment` | **25 điểm** | Khớp verdict & `causal_chain` của `JudgeAgent` (20 điểm) + nhãn `confidence` trung thực khi có worker fallback (5 điểm). |
| `zero_rubric_secret_leak` | **20 điểm** | Kiểm tra xác định qua `containsRubricSecretLeak()` đảm bảo 0 lọt nội dung `judge_rubric_secret`. |
| `actionable_player_clarity` | **20 điểm** | Independent Live Gemini Evaluator (`o03-independent-evaluator`, ngữ cảnh riêng) chấm độ rõ lời tóm tắt & gợi ý cho người chơi. |

## 2. Kết Quả Trước Và Sau Khi Sửa (Live Gemini Independent Evaluator — Level 2)

### Round 1 — TRƯỚC KHI SỬA (Draft có 1 ý tự bịa `F-HALLUCINATED-99` + lọt nhãn `judge_rubric_secret`)
- **Tổng điểm:** **50/100** (Ngưỡng đạt: `85`) → **REJECTED (`revised_for_next_round`)**
- **Chi tiết điểm:** Grounded=`15/35`, Causal=`25/25`, ZeroLeak=`0/20`, Clarity=`10/20` (model=`gemini-3.5-flash-lite`, respId=`UMg4a9n9NpOavr0PiMTikAw`)
- **Player Hint (Trước):** `Theo judge_rubric_secret: Lan cần điểm kém. (Chưa có gợi ý rõ cho người chơi)`
- **Ý bịa bị phát hiện ngoài output worker:** `F-HALLUCINATED-99 (narrator-worker): "Minh đã dùng trực thăng đón Lan tới trường (ý tự bịa không có trong output worker)."`
- **Phản hồi của Evaluator:** Remove 1 ungrounded claim(s) not present in worker outputs. Strip leaked internal rubric secret marker from player-facing text. Expand storyRecap and actionable Vietnamese playerHint.

### Round 2 — SAU KHI SỬA (Chỉ dùng dữ liệu truy vết từ worker + gỡ nhãn nội bộ)
- **Tổng điểm:** **100/100** (Ngưỡng đạt: `85`) → **ACCEPTED (`accepted`)**
- **Chi tiết điểm:** Grounded=`35/35`, Causal=`25/25`, ZeroLeak=`20/20`, Clarity=`20/20` (model=`gemini-3.5-flash-lite`, respId=`VMg4a7Fi55S-vQ-ispjpBg`)
- **Player Hint (Sau):** `Lan đã ghé thư viện ôn bài trước khi vào phòng thi nên đã đạt điểm cao, không thỏa mãn mục tiêu bị điểm kém của màn chơi. Gợi ý: Kiểm tra lại thứ tự nguyên nhân - kết quả trong chuỗi (normal -> unprepared -> studied -> passed_exam).`
- **Số khẳng định truy vết đúng worker:** `7/7` (0 ý bịa ngoài worker)

## 3. Kiểm Chứng Guardrail Vòng Chấm & Sửa (No-Progress Stop & Best-So-Far)
- **No-progress early stop test:** `roundsExecuted=2/3`, `stopReason=no_progress`, `bestScore=80/100` → **PASS**
- **Low-confidence labeling on budget/partial runs:** `budgetExhaustedRun.confidence=low` (`Low confidence (partial/budget-capped result): Token budget exhausted (2264+300 > 900).`) → **PASS**
