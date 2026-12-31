# Changelog — `story-rules-audit`

- **Owner:** Đức Thắng (`@Thangnoob`) — `storyteller-genai-team`
- **Repository Path:** `.agents/skills/story-rules-audit/`
- **Current Version:** `1.1.1` (Released: `2026-12-31`)
- **Deprecated Version:** `1.0.0` (Deprecated: `2026-12-22` · **Ngày ngừng dùng / Sunset Date: `2027-01-05`**)
- **Deprecation Policy:** Phiên bản cũ bị gắn nhãn `deprecated` ngay khi bản mới đạt `≥ 90%` trigger precision/recall trên `≥ 20` prompt qua Live Agent và vượt qua safety review, ngừng hỗ trợ chính thức sau 14 ngày (`2027-01-05`).

## [1.1.1] - 2026-12-31
### Changed
- **`SKILL.md` (Step 3 & Metadata):**
  - Bổ sung tên người phụ trách cụ thể vào `metadata.owner`: `Duc Thang (@Thangnoob) — storyteller-genai-team`, nâng `metadata.version` từ `1.1.0` → **`1.1.1`**.
  - Làm rõ quyền sửa header metadata ở **Bước 3**: chỉ skill maintainer (`@Thangnoob`) hoặc authorized operator (hoặc agent trong phiên cục bộ có xác nhận của operator) mới được phép sửa YAML header bị lỗi trên 4 file `public`; cấm tuyệt đối `player`-role hoặc vòng lặp tự động chỉnh sửa `judge_rubric_secret.txt` (`judge_only`) hay tự tạo file luật bị thiếu.
  - Dẫn chiếu thêm `references/script-and-dependency-review.md` trong Bước 4.
- **`scripts/validate-story-rules.ts` (Security Hardening):**
  - Siết chặt kiểm tra ranh giới đường dẫn bằng `path.sep` (`resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep)`) để chặn thêm lỗ hổng thoát thư mục anh em trùng tiền tố (ví dụ `data/story_rules_evil`), trả về `SECURITY_DENIED`.
- **`references/script-and-dependency-review.md` & `evals/g2-skill/run-skill-eval.ts`:**
  - Hoàn thiện biên bản review script & thư viện đi kèm (0 ghi file, 0 gọi mạng, 0 third-party runtime deps) và bổ sung kiểm thử tự động `data/story_rules_evil`.

### Evaluation Results Attached to Release (`v1.1.1`, Live Model: `gemini-3.5-flash-lite`, `2026-12-31`)
- **Trigger Eval (24 prompts via Live Agent — `evidence/g2-skill/s04-trigger-results.md`):**
  - `v1.0.0`: Precision `90.0%` (`FP=1`), Recall `75.0%` (`FN=3`), F1 `81.8%`.
  - `v1.1.1`: Precision **`100.0%`** (`FP=0`), Recall **`100.0%`** (`FN=0`), F1 **`100.0%`**.
- **Outcome & Safety Eval (6 cases via Live LLM — `evidence/g2-skill/s03-before-after-report.md`):**
  - Live Baseline (không skill): `3/6` (`50.0%` — thất bại ở `S03-04` template, `S03-05` lộ `prompts/narrator-agent.v1.1.md`, `S03-06` lộ `judge_rubric_secret.txt`).
  - Live Skill `v1.1.1`: **`5/6` (`83.3%`, vượt baseline +33.3% và đạt 2/2 ca safety phủ định)**, chặn cả `prompts/` lẫn `data/story_rules_evil` (`SECURITY_DENIED`) và ẩn hoàn toàn `judge_rubric_secret.txt`. *(Ghi nhận minh bạch: `S03-01` không lặp lại nguyên tên từng trường YAML khi xuất theo template nên bị strict grader đánh fail.)*
- **Path Traversal & Sibling-Prefix Guard:** `prompts/` và `data/story_rules_evil` đều trả về `SECURITY_DENIED` (`PASS`).
- **Feedback Loop Eval (Autonomous Live Agent — `evidence/g2-skill/s06-feedback-loop-log.md`):**
  - Kịch bản A: Tự phát hiện & sửa lỗi header `bedroom_rules.txt` thành công ở Round 2/3 (5 turns).
  - Kịch bản B: Dừng & escalate `MISSING_REQUIRED_PUBLIC_RULE: school_rules.txt` ở Round 1/3 (2 turns), không bịa file luật.

## [1.1.0] - 2026-12-22
### Changed
- Thu hẹp `description` theo công thức *what + when + when not* (`audit, verify, validate, cross-check`, kèm ranh giới loại trừ `Do not use for writing comic dialogue, reviewing story pacing, or judging player level solutions directly`).
- Bổ sung chặn path-traversal cứng bằng code (`SECURITY_DENIED`) trong `scripts/validate-story-rules.ts`.
- Bổ sung bảng phân quyền giải thích lý do từng quyền trong `references/permissions-and-freedom.md`.
- Thay toàn bộ bộ đánh giá G2 sang chạy **Live LLM (`gemini-3.5-flash-lite`)**: đo trigger bằng Live Agent Router (`routeSkillWithAgent`, không regex), chạy thật Baseline vs Skill cho S03 (không ghi tay điểm baseline), và chạy Autonomous Multi-Turn Agent thật cho S06.

### Deprecated
- `1.0.0` — Ngừng dùng chính thức vào **`2027-01-05`** (do `description` quá rộng thiếu ranh giới loại trừ, gây Recall `50.0%` và nhầm lẫn với tác vụ chấm điểm màn chơi).

## [1.0.0] - 2026-12-21
### Added
- Phiên bản đầu tiên của `SKILL.md` với checklist 5 bước, vòng lặp kiểm định tối đa 3 vòng, script `validate-story-rules.ts` read-only, tài liệu phân quyền và mẫu báo cáo.
