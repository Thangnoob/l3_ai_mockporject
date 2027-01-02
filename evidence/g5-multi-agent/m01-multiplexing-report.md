# M01 · Agent Multiplexing — Isolated Parallel Branches & Merged Verification

> **Single-Link Evidence Hub (M01):** Tổng hợp 3 phiên agent chạy song song trong 3 Git worktree & branch cô lập (0 file trùng lặp), lịch sử merge `--no-ff` vào `main`, và kết quả chạy bộ kiểm thử chung sau khi gộp.

- **Base Commit trước khi tách phiên:** `78f5e75`
- **Số phiên song song (fan-out):** `3` (đạt chuẩn 2–4 phiên, giới hạn cứng `MAX_FAN_OUT = 4`)
- **Số file bị sửa trùng giữa các phiên:** **0** (`disjoint_ownership = PASS`)
- **Bộ test chung sau khi gộp (`evals/g5-multi-agent/run-judge-tests.ts`):** **6/6 PASS** (`rubricIsolation=true`, `idempotency=true`)
- **Thời điểm xác thực:** `2027-01-02T09:36:14.557Z`

## 1. Danh Sách Các Branch & Worktree Cô Lập (0 File Chồng Chéo)

| Phiên Agent | Branch (Link GitHub) | Worktree Cô Lập | Commit | File Thuộc Quyền Sở Hữu (`git diff --name-only`) |
| --- | --- | --- | --- | --- |
| Session 1 — Judge & Causal Tests | [`feat/m01-worker-judge-tests`](https://github.com/Thangnoob/l3_ai_mockporject/tree/feat/m01-worker-judge-tests) | `.worktrees/worker-tests` | `d1c84ca` | `evals/g5-multi-agent/judge-causal-cases.json`, `evals/g5-multi-agent/run-judge-tests.ts` |
| Session 2 — Multi-Agent Architecture Docs | [`feat/m01-worker-api-docs`](https://github.com/Thangnoob/l3_ai_mockporject/tree/feat/m01-worker-api-docs) | `.worktrees/worker-docs` | `c597db7` | `docs/g5-multi-agent-architecture.md` |
| Session 3 — Judge & MCP API Review | [`feat/m01-worker-api-review`](https://github.com/Thangnoob/l3_ai_mockporject/tree/feat/m01-worker-api-review) | `.worktrees/worker-review` | `1f66144` | `docs/g5-api-review-findings.md` |

## 2. Kết Quả Tích Hợp Vào `main` (`git merge --no-ff`)

| Merge Commit | Nội Dung Tích Hợp | Xung Đột Textual |
| --- | --- | --- |
| `229e105` | merge(g5-m01): integrate feat/m01-worker-api-review (API security vs UX review) | 0 conflicts |
| `d2774f5` | merge(g5-m01): integrate feat/m01-worker-api-docs (multi-agent architecture) | 0 conflicts |
| `321942d` | merge(g5-m01): integrate feat/m01-worker-judge-tests (disjoint test suite) | 0 conflicts |

## 3. Kết Quả Bộ Test Chung Sau Khi Gộp

| Case ID | Level | Expected | Actual | Score | Rubric Leak | Status |
| --- | --- | --- | --- | --- | --- | --- |
| JC-01 | `level_1_minh_late` | `true` | `true` | 100 | NO | **PASS** |
| JC-02 | `level_1_minh_late` | `false` | `false` | 0 | NO | **PASS** |
| JC-03 | `level_1_minh_late` | `false` | `false` | 0 | NO | **PASS** |
| JC-04 | `level_1_minh_late` | `false` | `false` | 23 | NO | **PASS** |
| JC-05 | `level_2_lan_low_grade` | `true` | `true` | 100 | NO | **PASS** |
| JC-06 | `level_2_lan_low_grade` | `false` | `false` | 35 | NO | **PASS** |

## 4. Liên Kết Mã Nguồn Đã Gộp Trên `main`
- Shared Judge & Causal Tests: [`evals/g5-multi-agent/run-judge-tests.ts`](../../evals/g5-multi-agent/run-judge-tests.ts) · [`evals/g5-multi-agent/judge-causal-cases.json`](../../evals/g5-multi-agent/judge-causal-cases.json)
- Multi-Agent Architecture Docs: [`docs/g5-multi-agent-architecture.md`](../../docs/g5-multi-agent-architecture.md)
- Judge & MCP API Review Findings: [`docs/g5-api-review-findings.md`](../../docs/g5-api-review-findings.md)
