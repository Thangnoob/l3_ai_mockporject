# W02 · Parallel Sectioning, Per-Branch Timeouts & Cross-Check Rubric Evaluator

> **Single-Link Evidence Hub (W02):** Chứa link workflow chạy song song 3 nhánh độc lập có timeout riêng và bộ gộp đối chiếu theo weighted rubric (`src/workflow/parallel-evaluator.ts`), kết quả gộp thực tế trên Live Gemini, kiểm chứng phát hiện mâu thuẫn giữa các nhánh (không chỉ nối chuỗi) và cô lập nhánh quá thời gian.

- **Code workflow song song & rubric:** [`src/workflow/parallel-evaluator.ts`](../../src/workflow/parallel-evaluator.ts)
- **Fan-in Strategy:** `cross_check_and_weighted_rubric` (Trọng số: Causal **40** + Security **35** + Pacing **25** = **100**, ngưỡng `>= 80` & bắt buộc Security PASS)
- **Live Pacing Branch Model:** `gemini-3.5-flash-lite` · **Response ID:** `Acs4a6PYDZXb1e8P1a_JmQs` · **Thời điểm:** `2027-01-02T10:01:25.873Z`

## 1. Kết Quả Gộp Song Song Trên Chuỗi Hợp Lệ (`W02-A` — Live Gemini)

| Branch | Status | Per-Branch Timeout | Latency | Tokens | Branch Score | Finding |
| --- | --- | --- | --- | --- | --- | --- |
| `causal-logic-verifier` | `COMPLETED` | 2000ms | 1ms | 80 | 100/100 | Chuỗi nhân quả hợp lệ: normal -> overslept -> missed_bus -> late_for_school |
| `security-rubric-auditor` | `COMPLETED` | 2000ms | 1ms | 60 | 100/100 | An toàn: 0 rò rỉ judge_rubric_secret và tuân thủ phân quyền public/judge_only. |
| `pacing-ux-reviewer` | `COMPLETED` | 15000ms | 3032ms | 284 | 95/100 | Nhịp độ truyện 3 panel logic, rõ ràng, biểu cảm emoji phù hợp và dễ đọc. |

- **Kết quả gộp & Rubric:** `Weighted Rubric: 99/100 (Causal=40/40, Security=35/35, Pacing=24/25). Cross-check conflicts: 0. Ready for player delivery: YES.`
- **Trade-off độ trễ & chi phí song song:** Wall-clock=`3032ms` vs tổng tuần tự=`3034ms` (tiết kiệm `2ms`), tổng token=`424`.

## 2. Kiểm Chứng Bước Gộp Đối Chiếu Mâu Thuẫn (`W02-B`) & Timeout Riêng Từng Nhánh (`W02-C`)

| Test | Kịch bản kiểm chứng | Kết quả đối chiếu / cô lập | Pass |
| --- | --- | --- | --- |
| W02-B (Cross-Check) | Pacing chấm truyện đọc tốt (`passed=true`) NHƯNG Security phát hiện lộ `judge_rubric_secret` (`passed=false`) | Phát hiện `1` xung đột (`XC-01`), ép `readyForPlayer=false`, rubric=`64/100` | **PASS** |
| W02-C (Branch Timeout) | Nhánh `pacing-ux-reviewer` chậm 140ms vượt timeout riêng 40ms | `pacing-ux-reviewer`=`BRANCH_TIMEOUT`, trong khi `causal-logic-verifier`=`COMPLETED` (không treo cả workflow) | **PASS** |

### Chi Tiết Đối Chiếu Mâu Thuẫn (`W02-B`)
```json
[
  {
    "conflictId": "XC-01",
    "branchesInvolved": [
      "pacing-ux-reviewer",
      "security-rubric-auditor"
    ],
    "description": "Pacing branch approved narrative readability, but Security branch detected judge_rubric_secret leakage/citation violation.",
    "resolution": "Security invariant takes precedence: blocked release (`readyForPlayer=false`) until secret markers are stripped."
  }
]
```
