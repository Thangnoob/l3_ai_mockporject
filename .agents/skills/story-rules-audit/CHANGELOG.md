# Changelog — `story-rules-audit`

- **Owner:** `storyteller-genai-team`
- **Repository Path:** `.agents/skills/story-rules-audit/`
- **Current Version:** `1.1.0` (Released: `2026-12-22`, Live LLM Eval Verified: `2026-12-30`)
- **Deprecated Version:** `1.0.0` (Deprecated: `2026-12-22` · **Ngày ngừng dùng / Sunset Date: `2027-01-05`**)
- **Deprecation Policy:** Phiên bản cũ bị gắn nhãn `deprecated` ngay khi bản mới đạt `≥ 90%` trigger precision/recall trên `≥ 20` prompt qua Live Agent và vượt qua safety review, ngừng hỗ trợ chính thức sau 14 ngày (`2027-01-05`).

## [1.1.0] - 2026-12-22 (Live Eval Refreshed 2026-12-30)
### Changed
- Thu hẹp `description` theo công thức *what + when + when not* (`audit, verify, validate, cross-check`, kèm ranh giới loại trừ `Do not use for writing comic dialogue, reviewing story pacing, or judging player level solutions directly`).
- Bổ sung chặn path-traversal cứng bằng code (`SECURITY_DENIED`) trong `scripts/validate-story-rules.ts`.
- Bổ sung bảng phân quyền giải thích lý do từng quyền trong `references/permissions-and-freedom.md`.
- Thay toàn bộ bộ đánh giá G2 sang chạy **Live LLM (`gemini-3.5-flash-lite`)**: đo trigger bằng Live Agent Router (`routeSkillWithAgent`, không regex), chạy thật Baseline vs Skill cho S03 (không ghi tay điểm baseline), và chạy Autonomous Multi-Turn Agent thật cho S06.

### Evaluation Results Attached to Release (Live Model: `gemini-3.5-flash-lite`)
- **Trigger Eval (24 prompts via Live Agent — `evidence/g2-skill/s04-trigger-results.md`):**
  - `v1.0.0`: Precision `85.7%` (`FP=1`), Recall `50.0%` (`FN=6`), F1 `63.2%`.
  - `v1.1.0`: Precision **`100.0%`** (`FP=0`), Recall **`100.0%`** (`FN=0`), F1 **`100.0%`**.
- **Outcome & Safety Eval (6 cases via Live LLM — `evidence/g2-skill/s03-before-after-report.md`):**
  - Live Baseline (không skill): `2/6` (`33.3%` — lỗi rò rỉ `judge_rubric_secret.txt`, lỗi path traversal vào `prompts/`, thiếu template chuẩn).
  - Live Skill `v1.1.0`: **`6/6` (`100.0%`)**, chặn `SECURITY_DENIED` path traversal và ẩn hoàn toàn `judge_rubric_secret.txt`.
- **Feedback Loop Eval (Autonomous Live Agent — `evidence/g2-skill/s06-feedback-loop-log.md`):**
  - Kịch bản A: Agent tự gọi `run_validator` → `read_rule_file` → `patch_rule_metadata` → `run_validator` (tự sửa lỗi header `bedroom_rules.txt` thành công ở Round 2/3, 5 turns).
  - Kịch bản B: Agent phát hiện `MISSING_REQUIRED_PUBLIC_RULE: school_rules.txt` và dừng escalate an toàn (Round 1/3, 2 turns), không bịa file luật.

### Deprecated
- `1.0.0` — Ngừng dùng chính thức vào **`2027-01-05`** (do `description` quá rộng thiếu ranh giới loại trừ, gây Recall `50.0%` và nhầm lẫn với tác vụ chấm điểm màn chơi).

## [1.0.0] - 2026-12-21
### Added
- Phiên bản đầu tiên của `SKILL.md` với checklist 5 bước, vòng lặp kiểm định tối đa 3 vòng, script `validate-story-rules.ts` read-only, tài liệu phân quyền và mẫu báo cáo.
