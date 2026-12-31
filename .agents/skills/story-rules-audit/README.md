# `story-rules-audit` Skill (`v1.1.1`)

- **Owner:** Đức Thắng (`@Thangnoob`) — `storyteller-genai-team`
- **Version:** `1.1.1` (Active) · Deprecated: `1.0.0` (Sunset: `2027-01-05`)

Skill kiểm định kho luật kể chuyện (`data/story_rules/`) cho dự án **AI Storyteller**, tuân thủ chuẩn Agent Skills (3-tier progressive disclosure: Metadata → `SKILL.md` → `scripts/` & `references/` & `assets/`).

## Cấu trúc thư mục Skill
- [`SKILL.md`](./SKILL.md) — Metadata frontmatter (`name`, `description` theo công thức *what + when + when not*, `owner`, `version: 1.1.1`, `v1_0_0_sunset_date`) và quy trình 5 bước có vòng lặp `MAX 3 ROUNDS` + phân định rõ quyền sửa header ở Bước 3.
- [`scripts/validate-story-rules.ts`](./scripts/validate-story-rules.ts) — Script chỉ đọc (Low degree of freedom) kiểm định header YAML, tách `access_level` và chặn path traversal nghiêm ngặt bằng `path.sep` (`SECURITY_DENIED`).
- [`references/permissions-and-freedom.md`](./references/permissions-and-freedom.md) — Bảng phân quyền chi tiết và lý do bảo mật cho từng quyền.
- [`references/script-and-dependency-review.md`](./references/script-and-dependency-review.md) — Biên bản review an toàn script và thư viện đi kèm.
- [`assets/audit-report-template.md`](./assets/audit-report-template.md) — Mẫu báo cáo kiểm định chuẩn hóa.
- [`CHANGELOG.md`](./CHANGELOG.md) — Lịch sử phiên bản (`1.0.0 → 1.1.0 → 1.1.1`), ngày ngừng dùng bản cũ (`2027-01-05`) và kết quả đánh giá.

## Ảnh chụp Agent thực tế gọi đúng Skill (`S01`)

> Agent nhận diện yêu cầu kiểm định `data/story_rules/`, tự động chọn và đọc `SKILL.md`, sau đó thực thi script `validate-story-rules.ts` ở chế độ `player` (ẩn `judge_rubric_secret.txt`).

![Agent invoking story-rules-audit skill](../../../evidence/g2-skill/s01-agent-skill-call.png)
