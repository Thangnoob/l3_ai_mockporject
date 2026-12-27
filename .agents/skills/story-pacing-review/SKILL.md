---
name: story-pacing-review
description: Reviews generated 3-panel comic narrations and emoji choices produced by Narrator Agent for humor, clarity, and Vietnamese storytelling tone. Use when evaluating comic dialogue quality, storytelling pacing, or narration style. Do not use for auditing data/story_rules metadata, state transition integrity, or access_level file validation.
license: MIT
compatibility: node>=22
metadata:
  owner: storyteller-genai-team
  version: 1.0.0
  status: active
allowed-tools: read_file
---
# Story Pacing & Narration Review

1. Read the generated 3-panel comic strip output.
2. Verify each panel is concise (1–2 sentences) and matches its emoji visually.
3. Check that causal transitions read smoothly from Panel 1 → Panel 2 → Panel 3.
4. Return concise pass/fail notes per panel.
