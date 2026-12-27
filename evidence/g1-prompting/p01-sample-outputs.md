# P01 · 5 Output Mẫu Đúng Schema (`narrator-agent` v1.1.0 — AI Storyteller)

- **Prompt source:** `prompts/narrator-agent.v1.1.md` + `src/prompts/prompt-builder.ts`
- **Schema validator:** `NarratorOutputSchema` (`src/schemas/story-output.ts` — Zod `.strict()`)
- **Kết quả validate:** **5/5 VALID**

## Mẫu 1 (H01 — `minh_bedroom_oversleep`)
- **Input khung truyện:** `scene=bedroom, character=minh, current_state=normal, time=06:30`
- **Zod Schema Check:** `PASS (VALID)`
```json
{
  "narration": "Đồng hồ báo thức reo inh ỏi nhưng Minh vẫn tắt đi và trùm chăn ngủ nướng quá giờ.",
  "emoji": "⏰😴",
  "next_state": "overslept",
  "time_status": "07:10",
  "cited_rules": [
    "bedroom_rules"
  ],
  "is_unknown": false
}
```

## Mẫu 2 (H02 — `minh_bus_missed`)
- **Input khung truyện:** `scene=bus_stop, character=minh, current_state=overslept, time=07:10`
- **Zod Schema Check:** `PASS (VALID)`
```json
{
  "narration": "Vì ngủ quên, Minh chạy hụt hơi ra trạm xe buýt nhưng chuyến xe đúng giờ vừa đóng cửa lăn bánh mất hút.",
  "emoji": "🏃‍♂️💨🚌",
  "next_state": "missed_bus",
  "time_status": "07:25",
  "cited_rules": [
    "bus_stop_rules"
  ],
  "is_unknown": false
}
```

## Mẫu 3 (H03 — `minh_school_late`)
- **Input khung truyện:** `scene=school, character=minh, current_state=missed_bus, time=07:25`
- **Zod Schema Check:** `PASS (VALID)`
```json
{
  "narration": "Do lỡ xe buýt, Minh chạy bộ tới cổng trường lúc 07:45 và đành đứng nhìn bác bảo vệ khóa chặt cổng.",
  "emoji": "🏫🔒",
  "next_state": "late_for_school",
  "time_status": "07:45",
  "cited_rules": [
    "school_rules"
  ],
  "is_unknown": false
}
```

## Mẫu 4 (H08 — `lan_school_failed`)
- **Input khung truyện:** `scene=school, character=lan, current_state=unprepared, time=07:40`
- **Zod Schema Check:** `PASS (VALID)`
```json
{
  "narration": "Lan bước vào phòng thi với cái đầu trống rỗng vì thức đêm chơi game, không làm được bài và nhận điểm kém.",
  "emoji": "📝😰",
  "next_state": "failed_exam",
  "time_status": "09:00",
  "cited_rules": [
    "school_rules"
  ],
  "is_unknown": false
}
```

## Mẫu 5 (H11 — `abstention_unknown_scene`)
- **Input khung truyện:** `scene=moon_base, character=minh, current_state=normal, time=06:30`
- **Zod Schema Check:** `PASS (VALID)`
```json
{
  "narration": "Không tìm thấy luật tương tác cho bối cảnh \"moon_base\" trong kho quy tắc hiện tại của trò chơi.",
  "emoji": "❓",
  "next_state": "normal",
  "time_status": "06:30",
  "cited_rules": [],
  "is_unknown": true
}
```
