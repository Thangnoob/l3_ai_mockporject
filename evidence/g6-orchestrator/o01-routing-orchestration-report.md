# O01 · Routing & Worker Orchestration — Dispatch Log & Head-to-Head Benchmark

> **Single-Link Evidence Hub (O01):** Chứa link mã nguồn điều phối (`router.ts` + `story-orchestrator.ts`), giải trình chọn giữa Routing đơn giản vs Orchestrator-Workers, log 1 lần chia việc thật trên Live Gemini + Live MCP, kiểm chứng giới hạn cứng worker/chống đệ quy, và bảng benchmark thắng phương án đơn giản hơn trong cùng ngân sách.

- **Code điều phối:** [`src/orchestrator/router.ts`](../../src/orchestrator/router.ts) · [`src/orchestrator/story-orchestrator.ts`](../../src/orchestrator/story-orchestrator.ts)
- **Live Model:** `gemini` / `gemini-3.5-flash-lite` · **Thời điểm xác thực:** `2027-01-02T09:49:36.040Z`
- **Giới hạn cứng số worker (`MAX_ORCHESTRATOR_WORKERS = 4`):** thử fan-out=5 → `BLOCKED` (Requested fan-out 5 exceeds hard cap maxFanOut=4.)
- **Chống gọi đệ quy Orchestrator:** `orchestratorDepth = 1` → **BLOCKED (ORCHESTRATOR_RECURSION_BLOCKED)**

## 1. Thử Routing Đơn Giản Trước Khi Dùng Orchestrator (`routeStoryRequest`)

| Request ID | Loại yêu cầu | Pattern được chọn | Tuyến đích | Lý do |
| --- | --- | --- | --- | --- |
| RT-01 | `rule_lookup` | `simple_routing` | `rule_lookup_worker` | Zero panels supplied; simple deterministic routing to rule lookup suffices without orchestrator overhead. |
| RT-02 | `single_panel_preview` | `simple_routing` | `single_narrator_worker` | Single-panel preview with no cross-panel state propagation or independent grading; simple routing avoids unnecessary coordination cost. |
| RT-03 | `multi_panel_story_with_grading` | `orchestrator_workers_with_evaluator` | `story_orchestrator` | Multi-panel causal story requires sequential WorldState propagation across panels plus parallel isolated verification workers (Judge, Rule Grounding, Pacing) and grounded synthesis. |

## 2. Log Một Lần Chia Việc Cho Nhiều Worker (Live Gemini + Live MCP `stdio` — Level 1)

- **Trace ID:** `tr_ae7dc38318d4` · **Status:** `COMPLETED` · **Workflow Phase:** `COMPLETED` · **Verdict:** `passed=true, score=100/100`
- **Budget Used:** `9733/16000` tokens · `$0.00487/$0.05` · `8/14` steps · maxFanOut=`3/4`

| Subtask ID | Phase | Worker | Status | Tokens | Latency | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| `SUB-NAR-1` | `simulating` | `narrator-worker` | `COMPLETED` | 2268 | 1052ms | Panel #1 bedroom(minh): normal -> overslept @ 07:10 |
| `SUB-NAR-2` | `simulating` | `narrator-worker` | `COMPLETED` | 2310 | 3892ms | Panel #2 bus_stop(minh): overslept -> missed_bus @ 07:25 |
| `SUB-NAR-3` | `simulating` | `narrator-worker` | `COMPLETED` | 2415 | 3865ms | Panel #3 school(minh): missed_bus -> late_for_school @ 07:45 |
| `SUB-VER-02` | `parallel_verification` | `rule-grounding-worker` | `COMPLETED` | 60 | 4ms | issues=0, fallback=false |
| `SUB-VER-03` | `parallel_verification` | `pacing-clarity-worker` | `COMPLETED` | 40 | 1ms | notes=1, fallback=false |
| `SUB-VER-01` | `parallel_verification` | `judge-causal-worker` | `COMPLETED` | 2321 | 3654ms | mode=live_llm, passed=true, score=100, fallback=false |
| `SUB-AGG-01` | `aggregation` | `evaluator-aggregator` | `COMPLETED` | 419 | 3090ms | rounds=1/3, bestScore=100/100, stop=threshold_met |

## 3. So Sánh Trong Cùng Ngân Sách: Simple Routing Baseline vs StoryOrchestrator

| Case | Kịch bản | Expected | Simple Router | StoryOrchestrator | Orchestrator Tokens (Cap 16,000) |
| --- | --- | --- | --- | --- | --- |
| BM-01 | Level 1 valid chain (bedroom -> bus_stop -> school) | `true` | `true` (**PASS**) | `true` (**PASS**) | 7561 (in budget) |
| BM-02 | Level 1 reversed timeline (school -> bedroom -> bus_stop) | `false` | `true` (**FAIL**) | `false` (**PASS**) | 7667 (in budget) |
| BM-03 | Level 2 valid chain (bedroom -> bus_stop -> school) | `true` | `true` (**PASS**) | `true` (**PASS**) | 7551 (in budget) |
| BM-04 | Level 2 library sabotage (bedroom -> library -> school) | `false` | `true` (**FAIL**) | `false` (**PASS**) | 7432 (in budget) |

- **Tổng kết Gateway O01:** `StoryOrchestrator` đạt **4/4 (100%)** trong cùng ngân sách, vượt trội so với `SimpleRouterBaseline` (**2/4 = 50%**) vì định tuyến tĩnh không truyền được `WorldState` xuyên khung để bắt lỗi `confused_timeline` (BM-02) và `library -> studied -> passed_exam` (BM-04).
