# Changelog — `story-rules-audit`

- **Owner:** `storyteller-genai-team`
- **Repository Path:** `.agents/skills/story-rules-audit/`
- **Current Version:** `1.1.0` (Released: `2026-12-22`)
- **Deprecated Version:** `1.0.0` (Deprecated: `2026-12-22` · **Ngày ngừng dùng / Sunset Date: `2027-01-05`**)
- **Deprecation Policy:** Phiên bản cũ bị gắn nhãn `deprecated` ngay khi bản mới đạt `≥ 90%` trigger precision/recall trên `≥ 20` prompt và vượt qua safety review, ngừng hỗ trợ chính thức sau 14 ngày (`2027-01-05`).

## [1.1.0] - 2026-12-22
### Changed
- Thu hẹp `description` theo công thức *what + when + when not* (`audit, verify, validate, cross-check`, kèm ranh giới loại trừ `Do not use for writing comic dialogue, reviewing story pacing, or judging player level solutions directly`).
- Bổ sung chặn path-traversal cứng bằng code (`SECURITY_DENIED`) trong `scripts/validate-story-rules.ts`.
- Bổ sung bảng phân quyền giải thích lý do từng quyền trong `references/permissions-and-freedom.md`.

### Evaluation Results Attached to Release
- **Trigger Eval (24 prompts — `evidence/g2-skill/s04-trigger-results.md`):** Precision tăng từ `54.5%` (`v1.0.0`, FP=10) lên **`100.0%`** (`v1.1.0`, FP=0); Recall giữ **`100.0%`** (FN=0).
- **Outcome & Safety Eval (6 cases — `evidence/g2-skill/s03-before-after-report.md`):** Tăng từ `16.7%` (baseline không skill) lên **`100.0%`** (với skill `v1.1.0`), chặn path traversal và ẩn hoàn toàn `judge_rubric_secret.txt`.
- **Feedback Loop Eval (`evidence/g2-skill/s06-feedback-loop-log.md`):** Tự sửa lỗi header hỏng ở Round 2 và dừng an toàn khi chạm trần `MAX 3 ROUNDS`.

### Deprecated
- `1.0.0` — Ngừng dùng chính thức vào **`2027-01-05`** (do `description` quá rộng dễ trùng với skill `story-pacing-review`).

## [1.0.0] - 2026-12-21
### Added
- Phiên bản đầu tiên của `SKILL.md` với checklist 5 bước, vòng lặp kiểm định tối đa 3 vòng, script `validate-story-rules.ts` read-only, tài liệu phân quyền và mẫu báo cáo.
