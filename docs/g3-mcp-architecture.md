# T02 · Kiến Trúc MCP (`Host / Client / Server`), Primitives & Transport (`AI Storyteller`)

> **Single-link Evidence Hub (T02):** Tài liệu kiến trúc MCP đầy đủ kèm link trực tiếp tới MCP Server/Client thật bằng `@modelcontextprotocol/sdk` (`StdioServerTransport` JSON-RPC 2.0), bảng phân biệt **Tools vs Resources vs Prompts**, hướng dẫn chọn **stdio vs Streamable HTTP**, và ảnh chụp client gọi thành công server.

- **Mã nguồn MCP Server:** [`src/mcp/server.ts`](../src/mcp/server.ts)
- **Mã nguồn MCP Client:** [`src/mcp/client.ts`](../src/mcp/client.ts)
- **Tool Schemas & Permissions:** [`src/mcp/tool-schemas.ts`](../src/mcp/tool-schemas.ts) · [`src/mcp/permissions.ts`](../src/mcp/permissions.ts)
- **Demo Client gọi Server (`npm run demo:mcp`):** [`src/cli/mcp-demo.ts`](../src/cli/mcp-demo.ts)

---

## 1. Vai Trò Host / Client / Server Trong AI Storyteller

| Thành phần | Triển khai thực tế trong repo | Trách nhiệm chính |
| --- | --- | --- |
| **MCP Host** | [`src/cli/narrator-cli.ts`](../src/cli/narrator-cli.ts), [`src/cli/mcp-demo.ts`](../src/cli/mcp-demo.ts), [`evals/g3-mcp/run-mcp-eval.ts`](../evals/g3-mcp/run-mcp-eval.ts) | Quản lý phiên làm việc của người dùng/agent, khởi tạo MCP Client theo từng vai trò (`player`, `narrator`, `judge`), chạy vòng lặp LLM, thực thi chính sách quyền phía Host (`allow / ask / deny`) và cổng xác nhận HITL. |
| **MCP Client** | [`src/mcp/client.ts`](../src/mcp/client.ts) (`StorytellerMcpClient`) | Duy trì kết nối 1:1 qua `@modelcontextprotocol/sdk` (`StdioClientTransport`), thương lượng capabilities lúc khởi động (`initialize`), kiểm định Zod schema trước khi gửi, gọi `tools/*`, `resources/*`, `prompts/*`, và lọc sạch credentials trong trace (`scrubCredentials`). |
| **MCP Server** | [`src/mcp/server.ts`](../src/mcp/server.ts) (`ai-storyteller-mcp-server`) | Cung cấp dữ liệu kho luật (`data/story_rules/`) và thao tác `WorldState` qua JSON-RPC 2.0 (`StdioServerTransport`), đồng thời **tự kiểm soát phân quyền độc lập phía Server** (chống confused-deputy kể cả khi Host bị vượt qua). |

---

## 2. Phân Biệt 3 Server Primitives: Tools vs Resources vs Prompts

| Primitive | Ai chủ động gọi? | Mục đích & Đặc tính | Triển khai thực tế trong `src/mcp/server.ts` |
| --- | --- | --- | --- |
| **Tools** (`tools/list`, `tools/call`) | **Model-controlled** (LLM đề xuất gọi khi cần hành động/truy vấn động; Host/Server duyệt quyền trước khi chạy) | Thực thi hành động có tham số, có thể đọc có lọc hoặc thay đổi trạng thái (`WorldState`) | **6 tools:** `search_story_rules`, `update_character_state`, `submit_level_result`, `get_game_state`, `reset_level`, `delete_story_rule` (bị chặn vĩnh viễn bởi policy) |
| **Resources** (`resources/list`, `resources/read`) | **Application-controlled** (Host/ứng dụng chọn nạp làm ngữ cảnh chỉ đọc theo URI) | Cung cấp dữ liệu chỉ đọc định danh bằng URI (`story://...`), không gây side-effect | **4 resources:** `story://state`, `story://rules/bedroom_rules.txt`, `story://rules/bus_stop_rules.txt`, `story://rules/school_rules.txt` *(chặn đọc `story://rules/judge_rubric_secret.txt` bằng `ACCESS_DENIED`)* |
| **Prompts** (`prompts/list`, `prompts/get`) | **User-controlled** (Người dùng/ứng dụng chọn template chuẩn hóa có tham số) | Mẫu chỉ dẫn tái sử dụng được cho các quy trình lặp lại | **2 prompts:** `narrate_panel(scene)`, `judge_story_chain(level_id)` |

---

## 3. Khi Nào Dùng `stdio` vs Khi Nào Dùng `Streamable HTTP`

| Tiêu chí | `stdio` (`StdioServerTransport`) | `Streamable HTTP` |
| --- | --- | --- |
| **Cơ chế** | Host spawn MCP Server như tiến trình con cục bộ, trao đổi JSON-RPC 2.0 qua `stdin`/`stdout` (`stderr` dành cho log). | Giao tiếp qua HTTP/HTTPS (POST request + optional Server-Sent Events stream) giữa client và server chạy độc lập / từ xa. |
| **Khi nào nên dùng** | Công cụ chạy **local trên máy người dùng** (IDE, CLI agent như `narrator-cli.ts`, script eval, đọc file cục bộ `data/story_rules/`). Độ trễ cực thấp, không cần mở port mạng. | Dịch vụ **remote / nhiều người dùng (multi-tenant)** triển khai trên cloud/container, nhiều client truy cập đồng thời từ mạng ngoài hoặc cần tích hợp gateway/load balancer. |
| **Bảo mật đặc thù** | Cách ly theo quyền tiến trình OS cục bộ, truyền role qua biến môi trường (`MCP_ACTOR_ROLE`), không lộ port ra mạng. | Bắt buộc dùng **HTTPS/TLS**, xác thực **OAuth 2.1** với token gắn chặt `audience` (`aud`) & scope tối thiểu cho từng tool, kiểm tra `Origin` chống DNS rebinding. |
| **Trạng thái trong dự án** | **Đang dùng thực tế** trong `src/mcp/server.ts` & `src/mcp/client.ts`. | Phương án mở rộng khi triển khai AI Storyteller MCP Server lên cloud đa người chơi. |

---

## 4. Ảnh Chụp Client Gọi Thành Công MCP Server (`npm run demo:mcp`)

> Phiên chạy trực tiếp [`src/cli/mcp-demo.ts`](../src/cli/mcp-demo.ts) kết nối qua `StdioClientTransport` tới [`src/mcp/server.ts`](../src/mcp/server.ts), thực thi đầy đủ `tools/list`, `resources/list` + `resources/read`, `prompts/list` + `prompts/get`, và 3 lệnh `tools/call` (`ALLOW`, `is_error`, `DENY`).

![MCP Client calling Storyteller MCP Server over stdio](../evidence/g3-mcp/t02-mcp-client-server-demo.png)
