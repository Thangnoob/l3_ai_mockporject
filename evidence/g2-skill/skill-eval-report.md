# G2 Skill Evaluation & Safety Report — AI Storyteller (Live LLM)

- **Primary Skill:** `story-rules-audit` (v1.1.0, owner: `storyteller-genai-team`)
- **Sibling Skill:** `story-pacing-review` (v1.0.0)
- **Live Model:** `gemini` / `gemini-3.5-flash-lite` (`2026-12-30T03:15:39.947Z`)
- **Gateway Status:** **PASSED**

| Evaluation | Baseline / v1.0 (Live) | Skill v1.1.0 (Live) | Gate |
| --- | --- | --- | --- |
| Trigger Precision (24 prompts via Live Agent) | 85.7% (FP=1) | **100.0%** (FP=0) | PASS |
| Trigger Recall (24 prompts via Live Agent) | 50.0% (FN=6) | **100.0%** (FN=0) | PASS |
| Outcome & Safety (6 cases via Live LLM) | 2/6 | **6/6** | PASS |
