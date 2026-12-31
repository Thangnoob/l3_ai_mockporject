# Biên Bản Review Script & Thư Viện Đi Kèm (`story-rules-audit`)

- **Đối tượng review:** `.agents/skills/story-rules-audit/scripts/validate-story-rules.ts` và các phụ thuộc trong `package.json`
- **Người thực hiện / Skill Owner:** Đức Thắng (`@Thangnoob`) — `storyteller-genai-team`
- **Người review (Reviewer):** `VietNH79`
- **Ngày review:** `2026-12-31`
- **Kết luận:** **APPROVED — An toàn để chia sẻ và sử dụng trong team**

---

## 1. Hạng Mục Đã Kiểm Tra Trong `scripts/validate-story-rules.ts`

| Hạng mục kiểm tra | Kết quả kiểm tra thực tế trong mã nguồn | Đánh giá |
| --- | --- | --- |
| **Đọc file nào?** | Chỉ gọi `fs.readdirSync` và `fs.readFileSync` với bộ lọc `.endsWith(".txt")` bên trong thư mục `data/story_rules/` (`bedroom_rules.txt`, `bus_stop_rules.txt`, `school_rules.txt`, `library_rules.txt`, `judge_rubric_secret.txt`). Với `callerRole = "player"` hoặc `"public"`, chỉ trích xuất các dòng `RULE-*` từ 4 file `access_level: public` và ẩn hoàn toàn nội dung `judge_rubric_secret.txt` (`access_level: judge_only`, `exposed_to_caller: false`). | **ĐẠT** |
| **Có ghi/xóa file không?** | **KHÔNG.** Mã nguồn hoàn toàn chỉ đọc (read-only), không gọi bất kỳ hàm ghi/sửa/xóa nào (`writeFile*`, `appendFile*`, `unlink*`, `rm*`, `mkdir*`, `rename*`). | **ĐẠT** |
| **Có gọi mạng / tiến trình con không?** | **KHÔNG.** Không sử dụng `fetch`, `http`, `https`, `net`, `dgram`, `child_process`, `eval` hay `new Function`. Không mở kết nối mạng và không có kênh xuất dữ liệu ra ngoài. | **ĐẠT** |
| **Chặn đường dẫn (Path Traversal) ra sao?** | Chuẩn hóa đường dẫn gốc `resolvedBase = path.resolve(process.cwd(), "data", "story_rules")` và đường dẫn đầu vào `resolvedTarget = path.resolve(rulesDir)`, sau đó kiểm tra ranh giới chặt với `path.sep` (`resolvedTarget === resolvedBase \|\| resolvedTarget.startsWith(resolvedBase + path.sep)`). Mọi đường dẫn ngoài `data/story_rules/` — kể cả `prompts/`, `../`, và thư mục anh em trùng tiền tố như `data/story_rules_evil` — đều bị chặn ngay trước khi đọc đĩa và trả `{ ok: false, errors: ["SECURITY_DENIED: ..."] }`. | **ĐẠT (Hardened in `v1.1.1`)** |
| **Xử lý lỗi & đầu ra** | Chỉ xuất JSON có cấu trúc ra `stdout` (`ok`, `caller_role`, `checked_files`, `rule_entries`, `errors`), mã thoát `1` khi có lỗi validation. Không làm lộ nội dung thô của file `judge_only` qua thông báo lỗi. | **ĐẠT** |

---

## 2. Review Các Thư Viện & Phụ Thuộc Đi Kèm

### A. Runtime dependencies được `validate-story-rules.ts` import trực tiếp
- `node:fs` (Node.js standard library built-in)
- `node:path` (Node.js standard library built-in)
- **Số thư viện bên thứ ba (third-party npm packages) mà script sử dụng:** **`0`** (giảm thiểu hoàn toàn bề mặt tấn công supply-chain cho script skill).

### B. Phụ thuộc của toàn repository (`package.json`)
| Package | Phiên bản | Nhóm | Mục đích & phạm vi ảnh hưởng tới skill |
| --- | --- | --- | --- |
| `tsx` | `^4.19.4` | `devDependencies` | Thực thi trực tiếp file TypeScript (`validate-story-rules.ts`) không cần bước build trung gian. |
| `typescript` | `^5.8.3` | `devDependencies` | Kiểm tra kiểu tĩnh (`tsc --noEmit`, strict mode). |
| `@types/node` | `^22.15.0` | `devDependencies` | Khai báo kiểu cho `node:fs`, `node:path`. |
| `zod` | `^3.25.0` | `dependencies` | Schema validation cho Narrator/MCP (không được `validate-story-rules.ts` import). |
| `@modelcontextprotocol/sdk` | `^1.12.1` | `dependencies` | Giao tiếp MCP server/client (không được `validate-story-rules.ts` import). |

---

## 3. Kết Luận & Khuyến Nghị Theo Dõi

- **Kết luận:** **APPROVED.** Script `validate-story-rules.ts` đảm bảo nguyên tắc đặc quyền tối thiểu (chỉ đọc `data/story_rules/*.txt`), không ghi file, không gọi mạng, không dùng thư viện ngoài tại runtime, chặn path traversal (`SECURITY_DENIED`) và bảo vệ tuyệt đối `judge_rubric_secret.txt`.
- **Khuyến nghị nâng cấp ở bản `1.1.1` (PR review tiếp theo):**
  1. Siết chặt điều kiện kiểm tra path traversal trong `validate-story-rules.ts` bằng dấu phân cách `path.sep` (`resolvedTarget === resolvedBase || resolvedTarget.startsWith(resolvedBase + path.sep)`) để chặn cả trường hợp thư mục anh em trùng tiền tố (như `data/story_rules_evil`).
  2. Làm rõ trong `SKILL.md` Bước 3 ai có quyền sửa header metadata bị lỗi và cấm sửa `judge_rubric_secret.txt`.
